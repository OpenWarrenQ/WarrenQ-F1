//! 聚粒/余额不足（上游业务错误 `code=100019`）识别。
//!
//! gildata 网关欠费时**不会**返回非 2xx，而是把业务错误塞进两种载荷：
//! - HTTP 200 + 非 SSE JSON：`{"success":false,"code":100019,"message":"余额不足,请及时充值"}`；
//! - SSE 流内事件：`data: {"code":100019,"message":"余额不足,请及时充值"}` —— 缺 `type` 字段，
//!   `ResponsesStreamEvent` 反序列化失败后会被当未知事件丢弃，最终只剩
//!   `stream closed before response.completed`，再被当成可重试断流重连。
//!
//! 判定口径对齐 `ext/jy-financial-data/src/output.rs::is_insufficient_balance_response`：
//! 只信任结构化的 `code` / `message`（含 `error`、`errors` 子结构），
//! **禁止对整串文本做 `100019` 子串匹配** —— 工商/金融数据里该数字极易作为普通数值出现。
//!
//! 用户文案对齐源产品（`ui/src/ui/utils/error-message-map.ts`）：上游给了中文欠费文案就原样透传，
//! 否则拼兜底文案，保证前端 `shared/lib/balanceError.ts` 的关键词（余额不足/聚粒不足）必命中。

use serde_json::Value;

/// 上游欠费业务码（gildata 网关固定值）。
pub(crate) const INSUFFICIENT_BALANCE_CODE: i64 = 100019;
/// 上游欠费业务码的字符串编码（兼容 `code: "100019"`）。
const INSUFFICIENT_BALANCE_CODE_TEXT: &str = "100019";
/// 上游未给中文文案时的兜底用户文案（含“聚粒”关键词，前端依赖它识别）。
pub(crate) const INSUFFICIENT_BALANCE_FALLBACK_COPY: &str =
    "您的聚粒额度已用尽，当前对话已自动保留，恢复额度后可继续。";
/// 用户文案上限，避免把整段上游 body 塞进气泡。
const MAX_MESSAGE_CHARS: usize = 500;
/// 判定时扫描的 message 字段名（不同网关分别用 message / msg）。
const MESSAGE_KEYS: [&str; 3] = ["message", "msg", "errorMessage"];
/// 需要继续向下判定的子结构字段名。
const NESTED_KEYS: [&str; 2] = ["error", "errors"];

/// 中文欠费关键词（与前端 `isInsufficientBalanceError` 同口径，也是文案透传的判据）。
fn has_chinese_keyword(text: &str) -> bool {
    text.contains("余额不足") || text.contains("聚粒不足")
}

/// 是否为欠费文案：中文关键词，或英文 `insufficient ... balance`。
fn is_insufficient_balance_message(text: &str) -> bool {
    if has_chinese_keyword(text) {
        return true;
    }
    let lower = text.to_lowercase();
    lower.contains("insufficient") && lower.contains("balance")
}

/// `code` 严格相等（兼容 number `100019` 与 string `"100019"`），不做子串匹配。
fn is_insufficient_balance_code(code: Option<&Value>) -> bool {
    match code {
        Some(Value::Number(number)) => number.as_i64() == Some(INSUFFICIENT_BALANCE_CODE),
        Some(Value::String(text)) => text.trim() == INSUFFICIENT_BALANCE_CODE_TEXT,
        _ => false,
    }
}

/// 对象里的可展示文案（取第一个非空 message/msg/errorMessage）。
fn object_message_text(object: &serde_json::Map<String, Value>) -> Option<String> {
    MESSAGE_KEYS.iter().find_map(|key| {
        object
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    })
}

/// 截断超长文案（按字符，避免切坏 UTF-8）。
fn truncate(text: &str) -> String {
    if text.chars().count() <= MAX_MESSAGE_CHARS {
        return text.to_string();
    }
    let mut truncated: String = text.chars().take(MAX_MESSAGE_CHARS).collect();
    truncated.push_str("...");
    truncated
}

/// 用户可见文案：上游已给中文欠费文案就原样透传（源产品同口径），
/// 否则拼兜底文案 + 上游原文，保证前端关键词命中。
pub(crate) fn insufficient_balance_user_copy(upstream: &str) -> String {
    let trimmed = upstream.trim();
    if trimmed.is_empty() {
        return INSUFFICIENT_BALANCE_FALLBACK_COPY.to_string();
    }
    if has_chinese_keyword(trimmed) {
        return truncate(trimmed);
    }
    format!(
        "{INSUFFICIENT_BALANCE_FALLBACK_COPY}（上游：{}）",
        truncate(trimmed)
    )
}

/// 结构化判定：命中欠费返回用户文案。
pub(crate) fn insufficient_balance_message_from_value(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => {
            is_insufficient_balance_message(text).then(|| insufficient_balance_user_copy(text))
        }
        Value::Array(items) => items.iter().find_map(insufficient_balance_message_from_value),
        Value::Object(object) => {
            let nested_error = object.get(NESTED_KEYS[0]);
            if is_insufficient_balance_code(object.get("code"))
                || is_insufficient_balance_code(
                    nested_error.and_then(|error| error.get("code")),
                )
            {
                let message = object_message_text(object).or_else(|| {
                    nested_error
                        .and_then(Value::as_object)
                        .and_then(object_message_text)
                });
                return Some(insufficient_balance_user_copy(
                    message.as_deref().unwrap_or_default(),
                ));
            }
            if let Some(text) = object.get("message").and_then(Value::as_str)
                && is_insufficient_balance_message(text)
            {
                return Some(insufficient_balance_user_copy(text));
            }
            NESTED_KEYS
                .iter()
                .find_map(|key| object.get(*key).and_then(insufficient_balance_message_from_value))
        }
        _ => None,
    }
}

/// 从原始响应体（JSON 或纯文本）识别欠费并返回用户文案。
pub(crate) fn insufficient_balance_message_from_raw(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => insufficient_balance_message_from_value(&value),
        // 非 JSON：只认中文关键词，绝不匹配 `100019` 子串。
        Err(_) => has_chinese_keyword(trimmed).then(|| insufficient_balance_user_copy(trimmed)),
    }
}

#[cfg(test)]
#[path = "insufficient_balance_tests.rs"]
mod tests;
