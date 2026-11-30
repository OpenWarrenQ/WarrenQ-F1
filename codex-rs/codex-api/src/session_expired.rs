//! 会话失效（登录态过期/无效）识别：把上游鉴权失败收敛成一次终态 `Unauthorized`。
//!
//! gildata 网关的鉴权失败形态（`Authorization` 裸 token / `Bearer` 都适用）：
//! - HTTP 401 + `{"success":false,"code":20002,"message":"token失效"}`；
//! - 少数代理会把同一载荷包成 HTTP 200（`{"success":false,"code":20002,...}`），
//!   或塞进 SSE 事件里 —— 若不识别，流结束只会剩下可重试的
//!   `stream closed before response.completed`，前端既看不到"登录已过期"，还会白重连。
//!
//! 判定口径：
//! - 状态码 401 一律视为会话失效（HTTP 语义；`is_recoverable_auth_error` 也只认 401）；
//! - 业务码 `20002`（number/string）严格相等；
//! - 文案兜底只认明确的 token 失效短语，**不做裸 `token` 子串匹配**。
//!
//! **403 不在此列**：那是权限/资源类错误（cwd 未注册、MCP 拒绝），
//! 若据此跳登录会把已登录用户误踢出去（与 `web/ui/src/shared/lib/io.ts` 同口径）。

use serde_json::Value;

/// 上游鉴权失败业务码（gildata 网关固定值）。
pub(crate) const SESSION_EXPIRED_CODE: i64 = 20002;
/// 上游鉴权失败业务码的字符串编码。
const SESSION_EXPIRED_CODE_TEXT: &str = "20002";
/// 兜底用户文案（`codexErrorInfo=unauthorized` 由协议层带给前端，此处供无 UI 场景阅读）。
pub(crate) const SESSION_EXPIRED_COPY: &str = "登录状态已失效，请重新登录后再试。";
/// 明确表示登录态失效的短语（全小写比较；需完整出现）。
const SESSION_EXPIRED_PHRASES: [&str; 8] = [
    "token失效",
    "token无效",
    "token 失效",
    "token 无效",
    "无效的token",
    "invalid token",
    "token expired",
    "token已过期",
];
/// 判定时扫描的 message 字段名。
const MESSAGE_KEYS: [&str; 3] = ["message", "msg", "errorMessage"];
/// 需要继续向下判定的子结构字段名。
const NESTED_KEYS: [&str; 2] = ["error", "errors"];

/// 是否为鉴权失败的 HTTP 状态（只认 401；403 属权限类，不能据此登出）。
pub(crate) fn is_session_expired_status(status: http::StatusCode) -> bool {
    status == http::StatusCode::UNAUTHORIZED
}

/// `code` 严格相等（兼容 number `20002` 与 string `"20002"`）。
fn is_session_expired_code(code: Option<&Value>) -> bool {
    match code {
        Some(Value::Number(number)) => number.as_i64() == Some(SESSION_EXPIRED_CODE),
        Some(Value::String(text)) => text.trim() == SESSION_EXPIRED_CODE_TEXT,
        _ => false,
    }
}

/// 文案是否明确表示登录态失效。
fn is_session_expired_copy(text: &str) -> bool {
    let lower = text.to_lowercase();
    SESSION_EXPIRED_PHRASES
        .iter()
        .any(|phrase| lower.contains(phrase))
}

/// 对象里的可展示文案（第一个非空 message/msg/errorMessage）。
fn object_message_text(object: &serde_json::Map<String, Value>) -> Option<&str> {
    MESSAGE_KEYS.iter().find_map(|key| {
        object
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
    })
}

/// 结构化判定：命中鉴权失败返回上游文案（可能为空）。
pub(crate) fn session_expired_upstream_message(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => is_session_expired_copy(text).then(|| text.trim().to_string()),
        Value::Array(items) => items.iter().find_map(session_expired_upstream_message),
        Value::Object(object) => {
            let nested_error = object.get(NESTED_KEYS[0]);
            if is_session_expired_code(object.get("code"))
                || is_session_expired_code(nested_error.and_then(|error| error.get("code")))
            {
                return Some(
                    object_message_text(object)
                        .or_else(|| {
                            nested_error
                                .and_then(Value::as_object)
                                .and_then(object_message_text)
                        })
                        .unwrap_or_default()
                        .to_string(),
                );
            }
            if let Some(text) = object.get("message").and_then(Value::as_str)
                && is_session_expired_copy(text)
            {
                return Some(text.trim().to_string());
            }
            NESTED_KEYS.iter().find_map(|key| {
                object
                    .get(*key)
                    .and_then(session_expired_upstream_message)
            })
        }
        _ => None,
    }
}

/// 从原始响应体识别鉴权失败：结构化业务码优先，其次明确文案。
pub(crate) fn session_expired_upstream_message_from_raw(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => session_expired_upstream_message(&value),
        Err(_) => is_session_expired_copy(trimmed).then(|| trimmed.to_string()),
    }
}

/// 面向用户/日志的会话失效文案：固定中文说明 + 上游原话（若有）便于排查。
pub(crate) fn session_expired_copy(upstream: Option<&str>) -> String {
    let upstream = upstream.map(str::trim).unwrap_or_default();
    if upstream.is_empty() || upstream == SESSION_EXPIRED_COPY {
        return SESSION_EXPIRED_COPY.to_string();
    }
    format!("{SESSION_EXPIRED_COPY}（上游：{upstream}）")
}

#[cfg(test)]
#[path = "session_expired_tests.rs"]
mod tests;
