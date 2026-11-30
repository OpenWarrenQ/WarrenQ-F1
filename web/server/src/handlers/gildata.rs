//! gildata 上游纯转发：单一入口 `ANY /api/upstream/{*rest}`。
//!
//! 首段定上游族，其余路径由前端 entities 层配置
//! （`web/ui/src/entities/{auth,gift,skillMarket}/api.ts`），本服务只做方法/头/body 透传：
//! - `auth/...` → `{base}/oauth/v2/oauth/...`（WarrenQ 用户名/密码登录）
//! - `platform/...` → `{base}/platform/v2/...`（租户信息/用量/反馈等）
//! - `usercenter/...` → `{base}/usercenter/...`（登录日志等用户中心接口）
//! - `skill/...` → `{base}/assistant/v2/skill/...`（技能市场读/下载）
//! - `openSkill/...` → `{base}/assistant/v2/openSkill/...`（开放技能市场）
//! - `expert/...` → `{base}/assistant/v2/expert/...`（专家智库：typeList/list/summon）
//! - `openExperts/...` → `{base}/assistant/v2/openExperts/...`（开放专家智库）
//! - `terminal/...` → `{FRONT origin}/terminalWQ/...`（问卷 gift，FRONT origin 不带 `:8082`）
//!
//! 不做业务加工：登录两步组装、参数校验、envelope 解包都在前端；
//! `authorization` 头原样透传（正式登录显式 token；缺头时由 server 内存会话兜底注入 `Bearer`）；
//! terminal 族沿源口径：上游非 2xx 但 body 为合法 JSON 时以 200 透传，异常走 502；
//! 其余族状态码原样透传。
//!
//! 上游基址双变量：BASE（`--gildata-base-url` / `$GILDATA_BASE_URL`，带 `:8082/cloudtest`，登录/模型族）
//! 与 FRONT（`--gildata-front-base-url` / `$GILDATA_FRONT_BASE_URL`，terminal/交易日历族）；
//! 未配置时对应族回 502，服务照常启动。BASE 缺失回退 FRONT 兼容旧配置；FRONT 永不回退 BASE。
//!
//! 转发日志：每次转发记一行 JSON 到仓库根 `log/gildata-forward.log`
//! （方法/路径/上游目标/状态码/耗时/脱敏头/截断 body）。
//! 脱敏：`authorization/cookie/set-cookie/white-signature` 等头值、
//! JSON 内 password/secret/token 类字段、多 part password 段一律打码；
//! 二进制只记大小不记内容。日志写失败不影响转发（best-effort）。

use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};

use crate::infra::state::AppState;

/// 单次转发 body 上限（与 dev 代理一致）。
const MAX_BODY_BYTES: usize = 10 * 1024 * 1024;
/// 上游请求超时（测试环境慢 + 技能包下载，源端 gift 10s 口径太紧，放宽到 30s）。
const UPSTREAM_TIMEOUT_SECS: u64 = 30;

/// 上游族：由 `/api/upstream/` 后首段决定基址拼接与响应口径。
#[derive(Clone, Copy)]
enum Upstream {
    /// `{base}/oauth/v2/oauth/{rest}`（WarrenQ 用户名/密码登录）。
    Auth,
    /// `{base}/oauth/v2/{rest}`（oauth 根：短信验证码 generatorCode/sms 等）。
    OauthRoot,
    /// `{base}/platform/v2/{rest}`（租户信息等）。
    Platform,
    /// `{base}/usercenter/{rest}`（登录日志等用户中心接口）。
    Usercenter,
    /// `{base}/assistant/v2/skill/{rest}`（技能市场读/下载）。
    Skill,
    /// `{base}/assistant/v2/openSkill/{rest}`（开放技能市场，openApi 联调）。
    OpenSkill,
    /// `{base}/assistant/v2/expert/{rest}`（专家智库：typeList/list/summon）。
    Expert,
    /// `{base}/assistant/v2/openExperts/{rest}`（开放专家智库，openApi 联调）。
    OpenExperts,
    /// `{origin}/terminalWQ/{rest}`（问卷 gift；业务 JSON 非 2xx 以 200 透传）。
    Terminal,
}

impl Upstream {
    fn from_family_key(key: &str) -> Option<Self> {
        match key {
            "auth" => Some(Upstream::Auth),
            "oauthroot" => Some(Upstream::OauthRoot),
            "platform" => Some(Upstream::Platform),
            "usercenter" => Some(Upstream::Usercenter),
            "skill" => Some(Upstream::Skill),
            "openSkill" => Some(Upstream::OpenSkill),
            "expert" => Some(Upstream::Expert),
            "openExperts" => Some(Upstream::OpenExperts),
            "terminal" => Some(Upstream::Terminal),
            _ => None,
        }
    }

    fn upstream_prefix(self) -> &'static str {
        match self {
            Upstream::Auth => "/oauth/v2/oauth",
            Upstream::OauthRoot => "/oauth/v2",
            Upstream::Platform => "/platform/v2",
            Upstream::Usercenter => "/usercenter",
            Upstream::Skill => "/assistant/v2/skill",
            Upstream::OpenSkill => "/assistant/v2/openSkill",
            Upstream::Expert => "/assistant/v2/expert",
            Upstream::OpenExperts => "/assistant/v2/openExperts",
            Upstream::Terminal => "/terminalWQ",
        }
    }

    fn business_transparent(self) -> bool {
        matches!(self, Upstream::Terminal)
    }

    fn use_origin(self) -> bool {
        matches!(self, Upstream::Terminal)
    }
}

/// 单一入口 `{GET,...} /api/upstream/{*rest}`：首段定上游族，其余原样透传。
pub async fn upstream_proxy(State(s): State<AppState>, req: Request) -> Response {
    let started = Instant::now();
    let (parts, body) = req.into_parts();
    let method = parts.method.as_str().to_string();
    let full_path = parts
        .uri
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());

    if s.auth.check(&parts.headers).is_err() {
        emit_forward_log(
            s.io_log_enabled,
            ForwardLog {
                started,
                method: method.clone(),
                local_path: full_path.clone(),
                target: None,
                status: Some(401),
                req_headers: redacted_headers(&parts.headers),
                req_snippet: serde_json::Value::Null,
                resp_snippet: serde_json::Value::Null,
                error: Some("unauthorized".to_string()),
            },
        );
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }

    let (path, query) = match full_path.split_once('?') {
        Some((p, q)) => (p, format!("?{q}")),
        None => (full_path.as_str(), String::new()),
    };
    // `/api/upstream/{family}/{rest...}`：族由前端传入首段决定。
    let rel = path.strip_prefix("/api/upstream").unwrap_or(path);
    let rel = rel.strip_prefix('/').unwrap_or(rel);
    let (family_key, rest) = match rel.split_once('/') {
        Some((f, r)) => (f, format!("/{r}")),
        None => (rel, String::new()),
    };
    let Some(kind) = Upstream::from_family_key(family_key) else {
        emit_forward_log(
            s.io_log_enabled,
            ForwardLog {
                started,
                method: method.clone(),
                local_path: full_path.clone(),
                target: None,
                status: Some(400),
                req_headers: redacted_headers(&parts.headers),
                req_snippet: serde_json::Value::Null,
                resp_snippet: serde_json::Value::Null,
                error: Some("unknown upstream family".to_string()),
            },
        );
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(serde_json::json!({"error": "unknown upstream family"})),
        )
            .into_response();
    };
    let suffix = rest;
    if suffix.contains("..") {
        emit_forward_log(
            s.io_log_enabled,
            ForwardLog {
                started,
                method: method.clone(),
                local_path: full_path.clone(),
                target: None,
                status: Some(400),
                req_headers: redacted_headers(&parts.headers),
                req_snippet: serde_json::Value::Null,
                resp_snippet: serde_json::Value::Null,
                error: Some("bad proxy path".to_string()),
            },
        );
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(serde_json::json!({"error": "bad proxy path"})),
        )
            .into_response();
    }

    let base_opt: Option<String> = if kind.use_origin() {
        // terminalWQ 只用 FRONT origin（不带 :8082）；FRONT 未配直接 502，不回退 BASE。
        s.gildata_origin.clone()
    } else {
        s.gildata_base.clone()
    };
    let Some(base) = base_opt else {
        emit_forward_log(
            s.io_log_enabled,
            ForwardLog {
                started,
                method: method.clone(),
                local_path: full_path.clone(),
                target: None,
                status: Some(502),
                req_headers: redacted_headers(&parts.headers),
                req_snippet: serde_json::Value::Null,
                resp_snippet: serde_json::Value::Null,
                error: Some("gildata upstream not configured (GILDATA_BASE_URL)".to_string()),
            },
        );
        return (
            StatusCode::BAD_GATEWAY,
            axum::Json(
                serde_json::json!({"error": "gildata upstream not configured (GILDATA_BASE_URL)"}),
            ),
        )
            .into_response();
    };
    let target = format!(
        "{}{}{suffix}{query}",
        base.trim_end_matches('/'),
        kind.upstream_prefix()
    );

    let body_bytes = match axum::body::to_bytes(body, MAX_BODY_BYTES).await {
        Ok(b) => b,
        Err(_) => {
            emit_forward_log(
                s.io_log_enabled,
                ForwardLog {
                    started,
                    method: method.clone(),
                    local_path: full_path.clone(),
                    target: Some(target.clone()),
                    status: Some(400),
                    req_headers: redacted_headers(&parts.headers),
                    req_snippet: serde_json::Value::Null,
                    resp_snippet: serde_json::Value::Null,
                    error: Some("read request body failed".to_string()),
                },
            );
            return (
                StatusCode::BAD_REQUEST,
                axum::Json(serde_json::json!({"error": "read request body failed"})),
            )
                .into_response();
        }
    };
    let req_content_type = parts
        .headers
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let req_snippet = body_snippet(Some(req_content_type.as_str()), &body_bytes);

    let Ok(req_method) = reqwest::Method::from_bytes(parts.method.as_str().as_bytes()) else {
        emit_forward_log(
            s.io_log_enabled,
            ForwardLog {
                started,
                method: method.clone(),
                local_path: full_path.clone(),
                target: Some(target.clone()),
                status: Some(502),
                req_headers: redacted_headers(&parts.headers),
                req_snippet,
                resp_snippet: serde_json::Value::Null,
                error: Some("unsupported method".to_string()),
            },
        );
        return (
            StatusCode::BAD_GATEWAY,
            axum::Json(serde_json::json!({"error": "unsupported method"})),
        )
            .into_response();
    };

    let mut builder = s
        .http_client
        .request(req_method, &target)
        .timeout(std::time::Duration::from_secs(UPSTREAM_TIMEOUT_SECS));
    // 长效会话兜底：浏览器 token 缺失（关页重开/刷新后 explicitToken 丢失）时，
    // 优先读内存会话（前端登录即写），其次读 server 落盘文件作兼容。
    // 只在缺 `authorization` 时注入，不覆盖调用方显式头；读失败静默跳过。
    let has_authorization = parts
        .headers
        .contains_key(axum::http::header::AUTHORIZATION);
    if !has_authorization {
        if let Some(token) = read_gildata_session_token(&s).await {
            builder = builder.header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"));
        }
    }
    for (name, value) in parts.headers.iter() {
        if name == axum::http::header::HOST || is_hop_by_hop(name.as_str()) {
            continue;
        }
        if let (Ok(n), Ok(v)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            builder = builder.header(n, v);
        }
    }
    if parts.headers.get("x-forwarded-for").is_none() {
        builder = builder.header("x-forwarded-for", "127.0.0.1");
    }

    let upstream = match builder.body(body_bytes.to_vec()).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("gildata proxy to {target} failed: {e}");
            emit_forward_log(
                s.io_log_enabled,
                ForwardLog {
                    started,
                    method: method.clone(),
                    local_path: full_path.clone(),
                    target: Some(target.clone()),
                    status: Some(502),
                    req_headers: redacted_headers(&parts.headers),
                    req_snippet,
                    resp_snippet: serde_json::Value::Null,
                    error: Some(format!("upstream request failed: {e}")),
                },
            );
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "upstream request failed"})),
            )
                .into_response();
        }
    };

    let status = upstream.status().as_u16();
    let resp_content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mut resp_headers = HeaderMap::new();
    for (name, value) in upstream.headers().iter() {
        // 逐跳头不透传：body 已缓冲为整包，hyper 会自行设置 Content-Length；
        // 原样透传 Transfer-Encoding: chunked 会导致客户端解帧错乱（空包）。
        if is_hop_by_hop(name.as_str()) {
            continue;
        }
        let Ok(n) = name.as_str().parse::<axum::http::HeaderName>() else {
            continue;
        };
        let Ok(v) = axum::http::HeaderValue::from_bytes(value.as_bytes()) else {
            continue;
        };
        resp_headers.insert(n, v);
    }
    let bytes = match upstream.bytes().await {
        Ok(b) => b,
        Err(_) => {
            emit_forward_log(
                s.io_log_enabled,
                ForwardLog {
                    started,
                    method: method.clone(),
                    local_path: full_path.clone(),
                    target: Some(target.clone()),
                    status: Some(502),
                    req_headers: redacted_headers(&parts.headers),
                    req_snippet,
                    resp_snippet: serde_json::Value::Null,
                    error: Some("read upstream response failed".to_string()),
                },
            );
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "read upstream response failed"})),
            )
                .into_response();
        }
    };

    // 问卷 gift 口径：业务 JSON 非 2xx 以 200 透传，避免前端当网络错误。
    let status_code = if kind.business_transparent()
        && !(200..300).contains(&status)
        && serde_json::from_slice::<serde_json::Value>(&bytes).is_ok()
    {
        StatusCode::OK
    } else {
        StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY)
    };
    emit_forward_log(
        s.io_log_enabled,
        ForwardLog {
            started,
            method,
            local_path: full_path,
            target: Some(target),
            status: Some(status),
            req_headers: redacted_headers(&parts.headers),
            req_snippet,
            resp_snippet: body_snippet(Some(resp_content_type.as_str()), &bytes),
            error: None,
        },
    );
    let mut resp = Response::new(Body::from(bytes.to_vec()));
    *resp.status_mut() = status_code;
    *resp.headers_mut() = resp_headers;
    resp
}

// ─── 转发日志（JSONL，`log/gildata-forward.log`）───

/// body 片段上限（字符）。
const SNIPPET_CHARS: usize = 2000;

/// 敏感请求头：只记存在性，值打码。
const SENSITIVE_HEADERS: [&str; 6] = [
    "authorization",
    "cookie",
    "set-cookie",
    "white-signature",
    "x-auth-token",
    "proxy-authorization",
];

struct ForwardLog {
    started: Instant,
    method: String,
    local_path: String,
    target: Option<String>,
    status: Option<u16>,
    req_headers: serde_json::Value,
    req_snippet: serde_json::Value,
    resp_snippet: serde_json::Value,
    error: Option<String>,
}

fn emit_forward_log(enabled_io: bool, e: ForwardLog) {
    // Unified IO log (log/io-requests.log): same payload, kind=request.
    crate::infra::io_log::log_request(
        enabled_io,
        &e.method,
        &e.local_path,
        e.target.clone(),
        e.status,
        e.req_headers.clone(),
        e.req_snippet.clone(),
        e.resp_snippet.clone(),
        e.started.elapsed().as_millis(),
        e.error.clone(),
    );
    let latency_ms = e.started.elapsed().as_millis();
    let line = serde_json::json!({
        "ts_epoch_ms": epoch_ms(),
        "method": e.method,
        "local_path": e.local_path,
        "upstream": e.target,
        "upstream_status": e.status,
        "latency_ms": latency_ms,
        "req_headers": e.req_headers,
        "req_body": e.req_snippet,
        "resp_body": e.resp_snippet,
        "error": e.error,
    });
    tokio::spawn(async move {
        let path = resolve_forward_log_path();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
        }
        if let Ok(mut f) = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .await
        {
            use tokio::io::AsyncWriteExt;
            // 新文件先写 UTF-8 BOM：中文编辑器/PowerShell 按 GBK 打开无 BOM 文件会乱码。
            // web-dev 每次启动清空 log/，BOM 总在文件头；旧文件追加不受影响。
            let is_new = f.metadata().await.map(|m| m.len() == 0).unwrap_or(true);
            if is_new {
                let _ = f.write_all(b"\xef\xbb\xbf").await;
            }
            let _ = f.write_all(line.to_string().as_bytes()).await;
            let _ = f.write_all(b"\n").await;
        }
    });
}

fn epoch_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// RFC 2616 逐跳头（连接级语义，缓冲转发时不得透传）。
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
    HOP_BY_HOP.contains(&name.to_lowercase().as_str())
}

/// 本地日期 `YYYY-MM-DD`（按天拆分，与 `infra/io_log.rs` 同口径）。
fn local_date() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// 转发日志路径：`<dir>/gildata-forward-YYYY-MM-DD.log` 按天。
/// `CODEX_LOG_DIR` 优先（桌面安装包 `log/`），否则仓库根 `log/`（cwd 兼容）。
fn resolve_forward_log_path() -> PathBuf {
    let name = format!("gildata-forward-{}.log", local_date());
    if let Ok(v) = std::env::var("CODEX_LOG_DIR") {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join(name);
        }
    }
    if std::path::Path::new("web/ui/package.json").exists() {
        PathBuf::from("log").join(name)
    } else if std::path::Path::new("../ui/package.json").exists() {
        PathBuf::from("../../log").join(name)
    } else {
        PathBuf::from("log").join(name)
    }
}

/// 请求头脱敏：敏感头只记存在性。
fn redacted_headers(headers: &HeaderMap) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    for (name, value) in headers.iter() {
        let key = name.as_str().to_lowercase();
        if SENSITIVE_HEADERS.contains(&key.as_str()) {
            map.insert(key, serde_json::Value::String("[REDACTED]".to_string()));
        } else if let Ok(v) = value.to_str() {
            map.insert(key, serde_json::Value::String(truncate_chars(v, 500)));
        }
    }
    serde_json::Value::Object(map)
}

/// body 脱敏片段：JSON 递归打码敏感键，multipart 打码 password 段，二进制只记大小。
fn body_snippet(content_type: Option<&str>, bytes: &[u8]) -> serde_json::Value {
    if bytes.is_empty() {
        return serde_json::Value::Null;
    }
    let ct = content_type.unwrap_or("").to_lowercase();
    let text = match std::str::from_utf8(bytes) {
        Ok(t) => t,
        Err(_) => {
            return serde_json::Value::String(format!("<binary {} bytes>", bytes.len()));
        }
    };
    if ct.contains("octet-stream")
        || ct.contains("zip")
        || ct.contains("pdf")
        || ct.contains("image/")
        || ct.contains("video/")
        || ct.contains("audio/")
    {
        return serde_json::Value::String(format!("<binary {} bytes>", bytes.len()));
    }
    if ct.contains("json") || looks_like_json(text) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(text) {
            let redacted = redact_json(v).to_string();
            return serde_json::Value::String(truncate_chars(&redacted, SNIPPET_CHARS));
        }
    }
    if ct.contains("multipart") {
        return serde_json::Value::String(truncate_chars(
            &redact_multipart_password(text),
            SNIPPET_CHARS,
        ));
    }
    serde_json::Value::String(truncate_chars(text, SNIPPET_CHARS))
}

fn looks_like_json(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with('{') || t.starts_with('[')
}

/// JSON 递归脱敏：键名含 password/passwd/pwd/secret/token/authorization 的值打码。
fn redact_json(v: serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::Object(m) => serde_json::Value::Object(
            m.into_iter()
                .map(|(k, val)| {
                    let kl = k.to_lowercase();
                    if kl.contains("password")
                        || kl.contains("passwd")
                        || kl == "pwd"
                        || kl.contains("secret")
                        || kl.contains("token")
                        || kl == "authorization"
                    {
                        (k, serde_json::Value::String("[REDACTED]".to_string()))
                    } else {
                        (k, redact_json(val))
                    }
                })
                .collect(),
        ),
        serde_json::Value::Array(a) => {
            serde_json::Value::Array(a.into_iter().map(redact_json).collect())
        }
        other => other,
    }
}

/// multipart 打码：`name="password"` 段的值行替换，布局原样保留。
fn redact_multipart_password(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Vec::with_capacity(lines.len());
    let mut i = 0;
    while i < lines.len() {
        out.push(lines[i].to_string());
        if lines[i].to_lowercase().contains("name=\"password\"") {
            i += 1;
            // 跳过剩余头行与空行，打码第一个值行（边界行不动）。
            while i < lines.len() && (lines[i].trim().is_empty() || lines[i].contains(':')) {
                out.push(lines[i].to_string());
                i += 1;
            }
            if i < lines.len() && !lines[i].starts_with("--") {
                out.push("***REDACTED***".to_string());
                i += 1;
            }
            continue;
        }
        i += 1;
    }
    out.join("\n")
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let truncated: String = s.chars().take(max).collect();
    format!("{truncated}…[truncated]")
}

// ─── 模型会话内存存储（`POST/DELETE /api/gildata/session` + `GET /api/gildata/model-status`）───
//
// why：统一走 server 内存真相源（`AppState.gildata_session`），不再读盘/写盘；
// server 重启即掉线需重登，前端登录即写内存，内部接口实时拉取。
/// 读内存会话 token（唯一真相源，不读文件）。
async fn read_gildata_session_token(s: &crate::infra::state::AppState) -> Option<String> {
    if let Some(session) = s.gildata_session.read().await.as_ref() {
        let token = session.token.trim().to_string();
        if !token.is_empty() {
            return Some(token);
        }
    }
    None
}

/// `POST /api/gildata/session`：登录结果写入内存（不落盘，不记 token 明文）。
pub async fn save_gildata_session(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    let parsed: Result<SaveGildataSessionWire, _> = serde_json::from_value(body);
    let Ok(wire) = parsed else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "invalid session body"})),
        )
            .into_response();
    };
    let token = wire.token.trim().to_string();
    let user_id = wire.userId.trim().to_string();
    let tenant_id = wire.tenantId.trim().to_string();
    if token.is_empty() || user_id.is_empty() || tenant_id.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "token/userId/tenantId required"})),
        )
            .into_response();
    }
    // 内存唯一真相源：前端登录即生效，内部接口实时拉取；server 重启即失效需重登。
    {
        let mut guard = s.gildata_session.write().await;
        *guard = Some(crate::infra::state::GildataSession {
            token: token.clone(),
            user_id: user_id.clone(),
            tenant_id: tenant_id.clone(),
        });
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({"ok": true, "userId": user_id, "tenantId": tenant_id})),
    )
        .into_response()
}

#[allow(non_snake_case, dead_code)]
#[derive(serde::Deserialize)]
struct SaveGildataSessionWire {
    #[serde(default)]
    token: String,
    #[serde(default)]
    userId: String,
    #[serde(default)]
    userName: String,
    #[serde(default)]
    tenantId: String,
    #[serde(default)]
    tenantCode: String,
}

/// `GET /api/gildata/model-status`：只回就绪态，不回 token 明文（供 UI 显示默认模型）。
pub async fn gildata_model_status(State(s): State<AppState>, headers: HeaderMap) -> Response {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    let token_present = read_gildata_session_token(&s).await.is_some();
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "baseConfigured": s.gildata_base.is_some(),
            "tokenPresent": token_present,
            "ready": s.gildata_base.is_some() && token_present,
        })),
    )
        .into_response()
}

/// `DELETE /api/gildata/session`：登出清内存会话。
pub async fn delete_gildata_session(State(s): State<AppState>, headers: HeaderMap) -> Response {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    {
        let mut guard = s.gildata_session.write().await;
        *guard = None;
    }
    (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
}

#[cfg(test)]
mod daily_log_tests {
    use super::{local_date, resolve_forward_log_path};

    #[test]
    fn forward_name_is_dated() {
        let d = local_date();
        assert_eq!(d.len(), 10);
        let p = resolve_forward_log_path();
        let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        assert!(name.starts_with("gildata-forward-"), "name={name}");
        assert!(name.ends_with(".log"), "name={name}");
        assert!(name.contains(&d), "name={name} date={d}");
    }
}
