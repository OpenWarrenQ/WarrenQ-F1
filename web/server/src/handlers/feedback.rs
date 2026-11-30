//! 帮助与反馈 —— 日志采集上传（自有后端，白名单读本地 + 转发上游）。
//!
//! 对标源 `src/gateway/user-feedback-rpc.ts`（`logCollect` + `logUpload`）：
//! - 只收**当天** `YYYY-MM-DD.log`（本地时区），缺失/0 字节静默跳过；
//! - 白名单拼路径（`WARRENQ_APP_DIR` env > 回退 `D:\GILDATA\WarrenQ`），不接受调用方传路径；
//! - 单文件超 `MAX_SINGLE_BYTES`（2MB）只传尾部（按行对齐，静默截断）；
//! - 转发 `{base}/platform/v2/userFeedback/log/upload`（multipart `file` + `logType`），
//!   鉴权沿 `handlers/gildata.rs` 口径：显式 `authorization` 优先，否则内存会话兜底 `Bearer`。
//!
//! 路由：`GET /api/feedback/logs/collect?username=` / `POST /api/feedback/logs/upload`（JSON）。

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::infra::state::AppState;

/// 单文件上限 2MB：超限只传尾部（静默截断，不改文件名/信封）。
pub const MAX_SINGLE_BYTES: u64 = 2 * 1024 * 1024;
/// 上游请求超时（日志可到 MB 级，沿源 30s 口径）。
const UPSTREAM_TIMEOUT_SECS: u64 = 30;

/// 日志类型（沿源 `FEEDBACK_LOG_TYPES`，顺序即采集顺序）。
const LOG_TYPES: &[&str] = &[
    "UPDATE_LOG",
    "USERS_APP",
    "USER_HOME",
    "GATEWAY_INFO",
    "GATEWAY_ERROR",
];

/// 各类型相对安装根的候选子目录；`USER_HOME` 末尾追加 `username`。
fn candidate_segments(log_type: &str) -> Option<Vec<Vec<&'static str>>> {
    match log_type {
        "UPDATE_LOG" => Some(vec![vec!["Local", "UpdateLog"]]),
        "USERS_APP" => Some(vec![vec!["Local", "Users", "App"]]),
        "USER_HOME" => Some(vec![
            vec!["Local", "Users"],
            vec!["Local", "Users", "gildata"],
        ]),
        "GATEWAY_INFO" => Some(vec![vec!["WarrenqAIEngine", "service", "Log", "Info"]]),
        "GATEWAY_ERROR" => Some(vec![vec!["WarrenqAIEngine", "service", "Log", "Error"]]),
        _ => None,
    }
}

/// 安装根：`WARRENQ_APP_DIR` env 优先，否则回退默认安装位。
fn warrenq_app_dir() -> PathBuf {
    if let Ok(v) = std::env::var("WARRENQ_APP_DIR") {
        let t = v.trim().to_string();
        if !t.is_empty() {
            return PathBuf::from(t);
        }
    }
    PathBuf::from(r"D:\GILDATA\WarrenQ")
}

fn is_valid_username(v: &str) -> bool {
    !v.is_empty()
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn is_valid_filename(v: &str) -> bool {
    // `YYYY-MM-DD.log`（14 字符，防路径穿越）。
    if v.len() != 14 || !v.ends_with(".log") {
        return false;
    }
    let b = v.as_bytes();
    if b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    for (i, c) in b.iter().enumerate() {
        if i == 4 || i == 7 {
            continue;
        }
        if i >= 10 {
            break;
        }
        if !c.is_ascii_digit() {
            return false;
        }
    }
    !v.contains('/') && !v.contains('\\') && !v.contains("..")
}

fn is_valid_log_type(v: &str) -> bool {
    LOG_TYPES.contains(&v)
}

fn today_log_name() -> String {
    chrono::Local::now().format("%Y-%m-%d.log").to_string()
}

fn resolve_log_dirs(log_type: &str, root: &Path, username: &str) -> Vec<PathBuf> {
    let Some(cands) = candidate_segments(log_type) else {
        return Vec::new();
    };
    cands
        .into_iter()
        .map(|segs| {
            let mut p = PathBuf::from(root);
            for s in segs {
                p.push(s);
            }
            if log_type == "USER_HOME" {
                p.push(username);
            }
            p
        })
        .collect()
}

#[derive(Debug, Deserialize)]
pub struct CollectQuery {
    #[serde(default)]
    username: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LogEntry {
    log_type: String,
    filename: String,
    size: u64,
    candidate_index: usize,
    truncated: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadBody {
    #[serde(default)]
    username: String,
    #[serde(default)]
    log_type: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    candidate_index: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadResult {
    file_id: String,
    truncated: bool,
}

fn bad_request(msg: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

fn upstream_misconfigured() -> Response {
    (
        StatusCode::BAD_GATEWAY,
        Json(serde_json::json!({ "error": "gildata upstream not configured (GILDATA_BASE_URL)" })),
    )
        .into_response()
}

async fn session_token(s: &AppState) -> Option<String> {
    if let Some(sess) = s.gildata_session.read().await.as_ref() {
        let t = sess.token.trim().to_string();
        if !t.is_empty() {
            return Some(t);
        }
    }
    None
}

/// `GET /api/feedback/logs/collect?username=`：只扫当天非空日志。
pub async fn collect_feedback_logs(
    State(s): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CollectQuery>,
) -> Response {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "unauthorized" })),
        )
            .into_response();
    }
    let username = q.username.unwrap_or_default().trim().to_string();
    if !is_valid_username(&username) {
        return bad_request("username 必须是字母/数字/下划线/连字符组合");
    }
    let root = warrenq_app_dir();
    let log_name = today_log_name();
    let mut logs: Vec<LogEntry> = Vec::new();
    for log_type in LOG_TYPES {
        let dirs = resolve_log_dirs(log_type, &root, &username);
        for (idx, dir) in dirs.iter().enumerate() {
            let path = dir.join(&log_name);
            let meta = match tokio::fs::metadata(&path).await {
                Ok(m) => m,
                Err(_) => continue,
            };
            if !meta.is_file() || meta.len() == 0 {
                continue;
            }
            logs.push(LogEntry {
                log_type: log_type.to_string(),
                filename: log_name.clone(),
                size: meta.len(),
                candidate_index: idx,
                truncated: meta.len() > MAX_SINGLE_BYTES,
            });
        }
    }
    (StatusCode::OK, Json(serde_json::json!({ "logs": logs }))).into_response()
}

/// 尾部裁剪：超限只留最后 `MAX_SINGLE_BYTES`，并对齐到行首（丢弃首个不完整行）。
fn tail_truncate(mut bytes: Vec<u8>) -> (Vec<u8>, bool) {
    if bytes.len() as u64 <= MAX_SINGLE_BYTES {
        return (bytes, false);
    }
    let cut = bytes.len() - MAX_SINGLE_BYTES as usize;
    let mut start = cut;
    if let Some(pos) = bytes[cut..].iter().position(|&b| b == b'\n') {
        start = cut + pos + 1;
        if start >= bytes.len() {
            start = cut;
        }
    }
    bytes.drain(..start);
    (bytes, true)
}

fn build_multipart(boundary: &str, filename: &str, log_type: &str, file_bytes: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    out.extend_from_slice("Content-Disposition: form-data; name=\"logType\"\r\n\r\n".as_bytes());
    out.extend_from_slice(log_type.as_bytes());
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    out.extend_from_slice(
        format!("Content-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n")
            .as_bytes(),
    );
    out.extend_from_slice(b"Content-Type: text/plain\r\n\r\n");
    out.extend_from_slice(file_bytes);
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    out
}

/// `POST /api/feedback/logs/upload`：白名单读文件（超限裁尾）→ multipart 转发上游。
pub async fn upload_feedback_log(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<UploadBody>,
) -> Response {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "unauthorized" })),
        )
            .into_response();
    }
    let username = body.username.trim().to_string();
    let log_type = body.log_type.trim().to_string();
    let filename = body.filename.trim().to_string();
    if !is_valid_username(&username) {
        return bad_request("username 必须是字母/数字/下划线/连字符组合");
    }
    if !is_valid_log_type(&log_type) {
        return bad_request("logType 非法");
    }
    if !is_valid_filename(&filename) {
        return bad_request("filename 必须是 YYYY-MM-DD.log 格式");
    }
    let root = warrenq_app_dir();
    let cands = resolve_log_dirs(&log_type, &root, &username);
    if cands.is_empty() {
        return bad_request("logType 非法");
    }
    let idx = body.candidate_index.unwrap_or(0);
    if idx >= cands.len() {
        return bad_request("candidateIndex 越界");
    }
    let path = cands[idx].join(&filename);
    let raw = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(e) => {
            return (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "error": format!("日志读取失败：{e}") })),
            )
                .into_response();
        }
    };
    if raw.is_empty() {
        return bad_request("日志为空，跳过上传");
    }
    let (kept, truncated) = tail_truncate(raw);
    let Some(base) = s.gildata_base.clone() else {
        return upstream_misconfigured();
    };
    let target = format!(
        "{}/platform/v2/userFeedback/log/upload",
        base.trim_end_matches('/')
    );
    let boundary = format!("----feedback{}", uuid::Uuid::new_v4().simple());
    let multipart = build_multipart(&boundary, &filename, &log_type, &kept);
    let content_type = format!("multipart/form-data; boundary={boundary}");
    let mut builder = s
        .http_client
        .post(&target)
        .timeout(Duration::from_secs(UPSTREAM_TIMEOUT_SECS))
        .header(header::CONTENT_TYPE, content_type);
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        builder = builder.header(header::AUTHORIZATION, auth.to_string());
    } else if let Some(token) = session_token(&s).await {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    builder = builder.header("x-forwarded-for", "127.0.0.1");
    let resp = match builder.body(multipart).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("feedback log upload to {target} failed: {e}");
            return (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": "upstream request failed" })),
            )
                .into_response();
        }
    };
    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(_) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": "read upstream response failed" })),
            )
                .into_response();
        }
    };
    let value: serde_json::Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": "upstream response not json" })),
            )
                .into_response();
        }
    };
    let success = value
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let code = value.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if !success || code != 0 {
        let message = value
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("接口返回失败");
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": format!("日志上传失败：{message}") })),
        )
            .into_response();
    }
    let file_id = value
        .get("data")
        .and_then(|d| d.get("fileId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if file_id.is_empty() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "上传失败，未返回fileId" })),
        )
            .into_response();
    }
    (
        StatusCode::OK,
        Json(serde_json::json!(UploadResult { file_id, truncated })),
    )
        .into_response()
}
