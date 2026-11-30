//! 统一媒体直链：`GET /api/media?path=<绝对路径> | ?url=<http(s)>`。
//!
//! 前端 `<img>` / `<a>` 直接用同源地址，不走 `ws + base64`：
//! - `path`：工作区内或工作区外任意绝对路径（文件需存在且为媒体类型），
//!   `tokio::fs` 流式直出，不整包进内存；支持 `Range` / `ETag`。
//! - `url`：`http(s)` 远端图片/附件，经 `state.http_client` 流式透传
//!   （复用 `file_proxy` 逐跳头剥离 + 60s 超时口径）。
//!
//! 安全：
//! - 只读：路由只注册 `GET`（axum `get` 同时响应 `HEAD`）；
//! - 本地只放行媒体扩展名 + `Content-Type` 白名单（防任意文件外带）；
//! - 远端仅放行 `http/https`，拦截字面内网 IP（防 SSRF），`<img>` 无鉴权头与静态资源同口径放行。

use std::path::Path;
use std::time::Duration;

use axum::{
    body::Body,
    extract::{Query, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::infra::state::AppState;

/// 上游请求超时（与 `file_proxy` 同口径）。
const UPSTREAM_TIMEOUT_SECS: u64 = 60;

/// 本地单文件上限（防超大文件拖垮网关；图片/产物场景足够）。
const MAX_LOCAL_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// 流式分片大小。
const CHUNK_SIZE: usize = 64 * 1024;

/// 允许直出的本地扩展名（小写比较，含图片/音视频 + 常用文档 office/wps/open-doc/rtf/epub + 纯文本代码；html/htm 只看源码不执行）。
const ALLOWED_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "avif", "tif", "tiff", "heic",
    "heif", "mp4", "webm", "mov", "m4v", "mkv", "avi", "mp3", "wav", "ogg", "m4a", "aac", "flac",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "epub", "wps",
    "et", "dps", "md", "markdown", "txt", "log", "json", "jsonl", "csv", "tsv", "xml", "yaml",
    "yml", "toml", "ini", "cfg", "conf", "html", "htm", "css", "js", "mjs", "cjs", "ts", "tsx",
    "jsx", "vue", "py", "rs", "go", "java", "c", "h", "cpp", "hpp", "cs", "php", "rb", "sql", "sh",
    "bat", "ps1", "tex", "rst", "adoc", "org",
];

/// 允许直出的 `Content-Type` 前缀白名单。
const ALLOWED_CONTENT_PREFIX: &[&str] = &["image/", "video/", "audio/", "text/"];

#[derive(Debug, Deserialize)]
pub(crate) struct MediaQuery {
    pub(crate) path: Option<String>,
    pub(crate) url: Option<String>,
}

/// `GET /api/media`：`path` 与 `url` 二选一。
pub async fn media_proxy(
    State(s): State<AppState>,
    Query(q): Query<MediaQuery>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            axum::Json(serde_json::json!({"error": "method not allowed"})),
        )
            .into_response();
    }
    let is_head = method == Method::HEAD;
    let has_path = q.path.as_deref().is_some_and(|v| !v.trim().is_empty());
    let has_url = q.url.as_deref().is_some_and(|v| !v.trim().is_empty());
    if has_path == has_url {
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(serde_json::json!({"error": "query must contain exactly one of path|url"})),
        )
            .into_response();
    }
    if let Some(raw_url) = q.url {
        let raw_url = raw_url.trim().to_string();
        if !raw_url.is_empty() {
            return proxy_remote(&s, &raw_url, &headers, is_head).await;
        }
    }
    if let Some(raw_path) = q.path {
        return serve_local(&raw_path, &headers, is_head).await;
    }
    (
        StatusCode::BAD_REQUEST,
        axum::Json(serde_json::json!({"error": "missing path|url"})),
    )
        .into_response()
}

/// 本地绝对路径直出（工作区内外均可，仅媒体类型）。
async fn serve_local(raw: &str, headers: &HeaderMap, is_head: bool) -> Response {
    let raw = raw.trim();
    if raw.is_empty() || raw.contains('\0') {
        return bad_request("bad path");
    }
    let req_path = std::path::PathBuf::from(raw);
    if !req_path.is_absolute() {
        return bad_request("path must be absolute");
    }
    let canon = match tokio::fs::canonicalize(&req_path).await {
        Ok(p) => p,
        Err(e) => {
            return match e.kind() {
                std::io::ErrorKind::NotFound => not_found("file not found"),
                std::io::ErrorKind::PermissionDenied => forbidden("forbidden"),
                _ => bad_request("bad path"),
            };
        }
    };
    let meta = match tokio::fs::metadata(&canon).await {
        Ok(m) => m,
        Err(e) => {
            return match e.kind() {
                std::io::ErrorKind::NotFound => not_found("file not found"),
                std::io::ErrorKind::PermissionDenied => forbidden("forbidden"),
                _ => bad_request("bad path"),
            };
        }
    };
    if !meta.is_file() {
        return bad_request("not a file");
    }
    let len = meta.len();
    if len > MAX_LOCAL_FILE_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            axum::Json(serde_json::json!({"error": "file too large"})),
        )
            .into_response();
    }
    let content_type = content_type_for(&canon);
    let Some(content_type) = content_type else {
        return forbidden("unsupported media type");
    };
    let etag = etag_for(&meta, len);
    // 条件请求：`If-None-Match` 命中直接 304。
    if let Some(if_none) = headers.get(axum::http::header::IF_NONE_MATCH) {
        if let Ok(v) = if_none.to_str() {
            if etag_match(v, &etag) {
                let mut resp = StatusCode::NOT_MODIFIED.into_response();
                if let Ok(hv) = axum::http::HeaderValue::from_str(&etag) {
                    resp.headers_mut().insert(axum::http::header::ETAG, hv);
                }
                return resp;
            }
        }
    }
    // Range：仅支持单段 `bytes=start-end` / `bytes=start-`。
    let range = headers
        .get(axum::http::header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| parse_range(v, len));
    let (start, end, is_partial) = match range {
        Some((s, e)) => (s, e, true),
        None => (0, len, false),
    };
    if start >= len && len > 0 {
        return (
            StatusCode::RANGE_NOT_SATISFIABLE,
            axum::Json(serde_json::json!({"error": "invalid range"})),
        )
            .into_response();
    }
    let end = end.min(len);
    if end < start {
        return (
            StatusCode::RANGE_NOT_SATISFIABLE,
            axum::Json(serde_json::json!({"error": "invalid range"})),
        )
            .into_response();
    }
    let body_len = end.saturating_sub(start);

    let mut resp_headers = HeaderMap::new();
    if let Ok(v) = axum::http::HeaderValue::from_str(&content_type) {
        resp_headers.insert(axum::http::header::CONTENT_TYPE, v);
    }
    resp_headers.insert(
        axum::http::header::ACCEPT_RANGES,
        axum::http::HeaderValue::from_static("bytes"),
    );
    if let Ok(v) = axum::http::HeaderValue::from_str(&etag) {
        resp_headers.insert(axum::http::header::ETAG, v);
    }
    if let Ok(v) = axum::http::HeaderValue::from_str("public, max-age=3600") {
        resp_headers.insert(axum::http::header::CACHE_CONTROL, v);
    }
    // 文件名供下载兜底（非 ASCII 用 `filename*` 由浏览器自行处理，这里只给 ASCII 安全子集）。
    if let Some(name) = canon
        .file_name()
        .and_then(|n| n.to_str())
        .map(sanitize_filename)
    {
        if let Ok(v) = axum::http::HeaderValue::from_str(&format!("inline; filename=\"{name}\"")) {
            resp_headers.insert(axum::http::header::CONTENT_DISPOSITION, v);
        }
    }

    if is_head {
        if let Ok(v) = axum::http::HeaderValue::from_str(&body_len.to_string()) {
            resp_headers.insert(axum::http::header::CONTENT_LENGTH, v);
        }
        let mut resp = Response::new(Body::empty());
        *resp.status_mut() = if is_partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        };
        if is_partial {
            if let Ok(v) = axum::http::HeaderValue::from_str(&format!(
                "bytes {start}-{}/{len}",
                end.saturating_sub(1)
            )) {
                resp_headers.insert(axum::http::header::CONTENT_RANGE, v);
            }
        }
        *resp.headers_mut() = resp_headers;
        return resp;
    }

    let file = match tokio::fs::File::open(&canon).await {
        Ok(f) => f,
        Err(e) => {
            return match e.kind() {
                std::io::ErrorKind::NotFound => not_found("file not found"),
                std::io::ErrorKind::PermissionDenied => forbidden("forbidden"),
                _ => bad_request("bad path"),
            };
        }
    };
    let mut file = file;
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return bad_request("seek failed");
    }
    let remaining = body_len;
    let stream = async_stream::stream! {
        let mut file = file;
        let mut remaining = remaining;
        let mut buf = vec![0u8; CHUNK_SIZE];
        loop {
            if remaining == 0 {
                break;
            }
            let want = std::cmp::min(buf.len() as u64, remaining) as usize;
            match file.read(&mut buf[..want]).await {
                Ok(0) => break,
                Ok(n) => {
                    remaining -= n as u64;
                    yield Ok::<Vec<u8>, std::io::Error>(buf[..n].to_vec());
                }
                Err(e) => {
                    yield Err(e);
                    break;
                }
            }
        }
    };
    if let Ok(v) = axum::http::HeaderValue::from_str(&body_len.to_string()) {
        resp_headers.insert(axum::http::header::CONTENT_LENGTH, v);
    }
    let mut resp = Response::new(Body::from_stream(stream));
    *resp.status_mut() = if is_partial {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };
    if is_partial {
        if let Ok(v) = axum::http::HeaderValue::from_str(&format!(
            "bytes {start}-{}/{len}",
            end.saturating_sub(1)
        )) {
            resp_headers.insert(axum::http::header::CONTENT_RANGE, v);
        }
    }
    *resp.headers_mut() = resp_headers;
    resp
}

/// 远端 `http(s)` 透传（与 `file_proxy` 同口径：流式 + 剥离逐跳头）。
async fn proxy_remote(s: &AppState, raw_url: &str, headers: &HeaderMap, is_head: bool) -> Response {
    let lower = raw_url.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return bad_request("only http(s) url allowed");
    }
    let parsed = match reqwest::Url::parse(raw_url) {
        Ok(u) => u,
        Err(_) => return bad_request("bad url"),
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return bad_request("only http(s) url allowed");
    }
    let host = parsed.host_str().unwrap_or_default().to_string();
    if host.is_empty() {
        return bad_request("bad url host");
    }
    if is_blocked_host(&host) {
        return forbidden("blocked host");
    }
    let method = if is_head {
        reqwest::Method::HEAD
    } else {
        reqwest::Method::GET
    };
    let mut builder = s
        .http_client
        .request(method, parsed.clone())
        .timeout(Duration::from_secs(UPSTREAM_TIMEOUT_SECS));
    for (name, value) in headers.iter() {
        if name == axum::http::header::HOST || is_hop_by_hop(name.as_str()) {
            continue;
        }
        // `Range` / `If-None-Match` 等条件头原样透传，其余按需透传。
        if let (Ok(n), Ok(v)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            builder = builder.header(n, v);
        }
    }
    let upstream = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("media proxy to {raw_url} failed: {e}");
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "upstream request failed"})),
            )
                .into_response();
        }
    };
    let status = upstream.status();
    let mut resp_headers = upstream.headers().clone();
    for name in HOP_BY_HOP {
        resp_headers.remove(name);
    }
    let body = Body::from_stream(upstream.bytes_stream());
    let mut resp = Response::new(body);
    *resp.status_mut() = status;
    *resp.headers_mut() = resp_headers;
    resp
}

fn bad_request(msg: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        axum::Json(serde_json::json!({"error": msg})),
    )
        .into_response()
}

fn not_found(msg: &str) -> Response {
    (
        StatusCode::NOT_FOUND,
        axum::Json(serde_json::json!({"error": msg})),
    )
        .into_response()
}

fn forbidden(msg: &str) -> Response {
    (
        StatusCode::FORBIDDEN,
        axum::Json(serde_json::json!({"error": msg})),
    )
        .into_response()
}

/// 扩展名映射 + 白名单校验（未知扩展名直接拒绝，不做魔数嗅探，避免误放行）。
fn content_type_for(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        return None;
    }
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "m4v" => "video/x-m4v",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "pdf" => "application/pdf",
        "doc" | "wps" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" | "et" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" | "dps" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "odp" => "application/vnd.oasis.opendocument.presentation",
        "rtf" => "application/rtf",
        "epub" => "application/epub+zip",
        "md" | "markdown" => "text/markdown; charset=utf-8",
        "txt" | "log" => "text/plain; charset=utf-8",
        "json" => "application/json",
        "csv" => "text/csv; charset=utf-8",
        "tsv" => "text/tab-separated-values; charset=utf-8",
        "xml" => "text/xml; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        // 纯文本直出只看不跑；html/htm 故意不用 text/html，防点击执行脚本。
        "html" | "htm" | "yaml" | "yml" | "toml" | "ini" | "cfg" | "conf" | "jsonl" | "js"
        | "mjs" | "cjs" | "ts" | "tsx" | "jsx" | "vue" | "py" | "rs" | "go" | "java" | "c"
        | "h" | "cpp" | "hpp" | "cs" | "php" | "rb" | "sql" | "sh" | "bat" | "ps1" | "tex"
        | "rst" | "adoc" | "org" => "text/plain; charset=utf-8",
        _ => return None,
    };
    if ALLOWED_CONTENT_PREFIX.iter().any(|p| mime.starts_with(p))
        || mime == "application/pdf"
        || mime == "application/json"
        || mime == "application/msword"
        || mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        || mime == "application/vnd.ms-excel"
        || mime == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        || mime == "application/vnd.ms-powerpoint"
        || mime == "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        || mime == "application/vnd.oasis.opendocument.text"
        || mime == "application/vnd.oasis.opendocument.spreadsheet"
        || mime == "application/vnd.oasis.opendocument.presentation"
        || mime == "application/rtf"
        || mime == "application/epub+zip"
    {
        Some(mime.to_string())
    } else {
        None
    }
}

fn etag_for(meta: &std::fs::Metadata, len: u64) -> String {
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    format!("\"{len:x}-{modified_ms:x}\"")
}

fn etag_match(if_none: &str, etag: &str) -> bool {
    if if_none.trim() == "*" {
        return true;
    }
    if_none.split(',').any(|v| v.trim() == etag)
}

/// 解析单段 `Range: bytes=start-end | start-`，返回 `[start, end)`（end 为开区间）。
fn parse_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let v = header.trim().to_ascii_lowercase();
    let v = v.strip_prefix("bytes=")?;
    let (start_s, end_s) = v.split_once('-')?;
    if start_s.trim().is_empty() {
        // `bytes=-N` 后缀暂不支持，走全量。
        return None;
    }
    let start: u64 = start_s.trim().parse().ok()?;
    if end_s.trim().is_empty() {
        if start >= len {
            return Some((start, len));
        }
        return Some((start, len));
    }
    let end_inclusive: u64 = end_s.trim().parse().ok()?;
    if end_inclusive < start {
        return Some((start, start));
    }
    let end = end_inclusive.saturating_add(1).min(len);
    Some((start, end))
}

/// 字面内网/回环/保留 IP 拦截（DNS 名放行，`localhost` 显式拦截）。
fn is_blocked_host(host: &str) -> bool {
    let lower = host.trim().trim_matches(['[', ']']).to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    if lower == "localhost" || lower.ends_with(".localhost") {
        return true;
    }
    // 去掉端口残留（`Url::host_str` 已去端口，这里兜底）。
    let ip_part = lower.split(':').next().unwrap_or_default().to_string();
    let candidate = lower.clone();
    // 先尝试整体解析（含 IPv6），失败再尝试冒号前半段（兼容 `::1` 裁剪误伤）。
    if let Ok(ip) = candidate.parse::<std::net::IpAddr>() {
        return is_blocked_ip(ip);
    }
    if let Ok(ip) = ip_part.parse::<std::net::IpAddr>() {
        // 仅当原始 host 本身就是字面 IP 时才按 IP 判定，避免把普通域名误判。
        if ip_part == lower
            || lower.starts_with(&ip_part)
                && lower
                    .chars()
                    .all(|c| c.is_ascii_hexdigit() || c == '.' || c == ':' || c == '%')
        {
            return is_blocked_ip(ip);
        }
    }
    // 百分号编码的 `127.0.0.1` 等变形兜底。
    if candidate.contains("%31%32%37") || candidate.contains("%300") {
        return true;
    }
    false
}

fn is_blocked_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_documentation()
        }
        std::net::IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified() || v6.is_multicast(),
    }
}

/// RFC 2616 逐跳头（与 `file_proxy` 同表，代理时不得透传）。
const HOP_BY_HOP: [&str; 8] = [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

fn is_hop_by_hop(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    HOP_BY_HOP.contains(&lower.as_str())
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
}

#[cfg(test)]
mod tests {
    use super::{content_type_for, is_blocked_host, parse_range};
    use std::path::PathBuf;

    #[test]
    fn maps_image_extensions() {
        assert_eq!(
            content_type_for(&PathBuf::from("a.png")),
            Some("image/png".to_string())
        );
        assert_eq!(
            content_type_for(&PathBuf::from("A.JPG")),
            Some("image/jpeg".to_string())
        );
        assert_eq!(
            content_type_for(&PathBuf::from("a.md")),
            Some("text/markdown; charset=utf-8".to_string())
        );
        assert_eq!(
            content_type_for(&PathBuf::from("a.txt")),
            Some("text/plain; charset=utf-8".to_string())
        );
        assert_eq!(content_type_for(&PathBuf::from("a.exe")), None);
        assert_eq!(content_type_for(&PathBuf::from("a")), None);
    }

    #[test]
    fn blocks_private_hosts() {
        assert!(is_blocked_host("localhost"));
        assert!(is_blocked_host("127.0.0.1"));
        assert!(is_blocked_host("10.0.0.5"));
        assert!(is_blocked_host("192.168.1.10"));
        assert!(is_blocked_host("169.254.10.20"));
        assert!(is_blocked_host("0.0.0.0"));
        assert!(!is_blocked_host("test.webhome.in.gildata.com"));
        assert!(!is_blocked_host("pure.warrenq.com"));
    }

    #[test]
    fn parses_single_range() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 100)));
        assert_eq!(parse_range("bytes=100-", 1000), Some((100, 1000)));
        assert!(parse_range("bytes=-100", 1000).is_none());
        assert!(parse_range("items=0-10", 1000).is_none());
    }
}
