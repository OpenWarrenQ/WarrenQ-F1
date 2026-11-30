//! Mock 适配器：`stdin + 本地 HTTP` 先行，单测全覆盖。
//!
//! 线形：`{messageId, chatId, userId, userName?, text}` 全可选，缺省自动补。

use super::types::IMMessage;

/// 从 webhook JSON 解析 mock 入站（字段全可选，便于手工 curl）。
pub fn parse_mock_inbound(body: &serde_json::Value) -> IMMessage {
    let s = |keys: &[&str], fallback: &str| {
        for k in keys {
            if let Some(v) = body.get(*k).and_then(|v| v.as_str()) {
                let v = v.trim();
                if !v.is_empty() {
                    return v.to_string();
                }
            }
        }
        fallback.to_string()
    };
    let text = body
        .get("text")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
        .unwrap_or_default();
    IMMessage {
        platform: "mock".to_string(),
        message_id: s(&["messageId", "message_id"], "mock-msg-1"),
        chat_id: s(&["chatId", "chat_id"], "mock-chat"),
        user_id: s(&["userId", "user_id"], "mock-user"),
        user_name: body
            .get("userName")
            .or_else(|| body.get("user_name"))
            .and_then(|v| v.as_str())
            .map(|v| v.to_string()),
        text,
    }
}

/// mock 回文：透传文本，前缀标记便于断言。
pub fn echo_reply(text: &str) -> String {
    if text.trim().is_empty() {
        return "[mock] empty message".to_string();
    }
    format!("[mock] {}", text.trim())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_defaults() {
        let m = parse_mock_inbound(&serde_json::json!({}));
        assert_eq!(m.chat_id, "mock-chat");
        assert_eq!(m.platform, "mock");
    }

    #[test]
    fn echo_prefix() {
        assert_eq!(echo_reply("hi"), "[mock] hi");
    }
}
