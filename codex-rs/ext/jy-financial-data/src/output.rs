//! JY 输出（对齐源 `parseFinancialResponse` 534-621 行）。
//!
//! - 取 `data`（退 `results`）数组；无数组 → `(无数据返回)`；
//! - 每项取 `table_markdown`（空 → `(无数据)`），前拼 `origin_data.cardDesc` 与标题；
//! - 头部拼语义 refTag `<a class="chat_link_a" data-refId="...">[xxxx]</a>`，
//!   refId 前缀取 `en_api_name/type` 缩写（与源 `abbreviateEnName/buildSemanticRefId` 一致），随机 4 位；
//! - 欠费 `code 100019 / 余额不足` 强制提示（源 1375-1386 行），禁报“无数据”。

use codex_extension_api::ToolOutput;
use codex_extension_api::ToolPayload;
use codex_protocol::models::FunctionCallOutputContentItem;
use codex_protocol::models::FunctionCallOutputPayload;
use codex_protocol::models::ResponseInputItem;

pub(crate) struct JyOutput {
    text: String,
}

impl JyOutput {
    pub(crate) fn new(text: String) -> Self {
        Self { text }
    }
}

impl ToolOutput for JyOutput {
    fn log_output(&self) -> String {
        "[jy financial data output]".to_string()
    }

    fn success_for_logging(&self) -> bool {
        true
    }

    fn contains_external_context(&self) -> bool {
        true
    }

    fn to_response_item(&self, call_id: &str, _payload: &ToolPayload) -> ResponseInputItem {
        ResponseInputItem::FunctionCallOutput {
            call_id: call_id.to_string(),
            output: FunctionCallOutputPayload::from_content_items(vec![
                FunctionCallOutputContentItem::InputText {
                    text: self.text.clone(),
                },
            ]),
        }
    }
}

/// 缩写规则（源 `abbreviateEnName`）：camelCase 取大写+数字（如 Top10ShareHolders→T10S），
/// 无大写取前 4 位；转小写截断 4 位。
pub fn abbreviate_en_name(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let caps: String = trimmed.chars().filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).collect();
    let base = if caps.len() >= 2 {
        caps
    } else {
        trimmed
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .take(4)
            .collect()
    };
    base
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase()
        .chars()
        .take(4)
        .collect()
}

fn simple_rand4() -> String {
    use std::time::SystemTime;
    use std::time::UNIX_EPOCH;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let chars = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut out = String::with_capacity(4);
    let mut x = nanos.wrapping_add(0x9e37_79b9);
    for _ in 0..4 {
        x = x.wrapping_mul(1664525).wrapping_add(1013904223);
        let idx = (x >> 16) as usize % chars.len();
        out.push(chars[idx] as char);
    }
    out
}

fn semantic_ref_id(en_api_name: &str, type_name: &str) -> String {
    let prefix = {
        let p = abbreviate_en_name(en_api_name);
        if !p.is_empty() {
            p
        } else {
            abbreviate_en_name(type_name)
        }
    };
    let rand = simple_rand4();
    if prefix.is_empty() {
        format!("{}{}", rand, simple_rand4())
    } else {
        format!("{prefix}{rand}")
    }
}

fn ref_tag(id: &str) -> String {
    let short: String = id.chars().take(4).collect();
    format!(r#"<a class="chat_link_a" data-refId="{id}">[{short}]</a>"#)
}

/// 欠费兜底（对标源 `isInsufficientBalanceResponse` 467-508 行）：
/// 严格结构化判断，只信任 top-level 的 `code/message`，禁子串 `includes('100019')`——
/// 工商/金融数据（注册资本、统一社会信用代码等数字字段）中极易出现 `100019` 子串，
/// 子串匹配会把正常数据误判成欠费。字符串先 JSON 解析（网关欠费是标准 JSON），解析失败直接 false。
pub fn is_insufficient_balance_response(raw: &str) -> bool {
    let parsed: serde_json::Value = match serde_json::from_str(raw.trim()) {
        Ok(v) => v,
        Err(_) => return false,
    };
    // code 严格相等（兼容 number 100019 与 string "100019" 两种编码）。
    if let Some(code) = parsed.get("code") {
        if code.as_i64() == Some(100019) {
            return true;
        }
        if code.as_str() == Some("100019") {
            return true;
        }
    }
    // 兜底：仅当 top-level message 显式声明欠费时命中（不匹配 data 内任意子串）。
    let msg = parsed
        .get("message")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    if msg.is_empty() {
        return false;
    }
    if msg.contains("余额不足") || msg.contains("聚粒不足") {
        return true;
    }
    let lower = msg.to_lowercase();
    lower.contains("insufficient") && lower.contains("balance")
}

pub fn insufficient_balance_text(tool_name: &str) -> String {
    format!(
        "{tool_name} 当前额度不足（上游 code 100019），请充值/切换配额后重试；不要向用户谎称“无数据”。"
    )
}

/// 等价 `parseFinancialResponse`：输入已解析 JSON，输出模型文本。
pub fn render_financial_response(parsed: &serde_json::Value, _tool_name: &str) -> String {
    let data_array = parsed
        .get("data")
        .and_then(serde_json::Value::as_array)
        .or_else(|| parsed.get("results").and_then(serde_json::Value::as_array));
    let Some(items) = data_array else {
        return "(无数据返回)".to_string();
    };
    let mut blocks: Vec<String> = Vec::new();
    for item in items {
        let table = item
            .get("table_markdown")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let is_no_data = table.is_empty() || table == "(无数据)";
        let card_desc = item
            .get("origin_data")
            .and_then(|v| v.get("cardDesc"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let first_uo = item
            .get("url_object")
            .and_then(serde_json::Value::as_array)
            .and_then(|arr| arr.first())
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        let title = first_uo
            .get("title")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string();
        let en_name = first_uo
            .get("en_api_name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        let type_name = first_uo
            .get("type")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        let ref_id = semantic_ref_id(en_name, type_name);
        if is_no_data && first_uo.is_null() {
            continue;
        }
        let mut body = if table.is_empty() {
            "(无数据)".to_string()
        } else {
            table.to_string()
        };
        if !card_desc.is_empty() {
            body = format!("{card_desc}\n{body}");
        }
        if !title.is_empty() && !body.starts_with(&title) {
            body = format!("{title}\n{body}");
        }
        blocks.push(format!("{} {body}", ref_tag(&ref_id)));
    }
    if blocks.is_empty() {
        "(无数据返回)".to_string()
    } else {
        blocks.join("\n\n")
    }
}

/// 等价源 `parseWebSearchResponse`（`index.ts` 641-702 行）：
/// 解析 `{ data: [{ name/snippet/url/position/datePublishedDisplayText }] }`，
/// 每条拼 `refTag + title + snippet(+发布时间)`；空则 `(无搜索结果)`。
/// 注意与金融表解析区分：WebSearch 无 `table_markdown/url_object`，误用金融解析必空。
pub fn render_websearch_response(parsed: &serde_json::Value) -> String {
    let Some(items) = parsed.get("data").and_then(serde_json::Value::as_array) else {
        return "(无搜索结果)".to_string();
    };
    let mut blocks: Vec<String> = Vec::new();
    for (idx, item) in items.iter().enumerate() {
        let name = item
            .get("name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let snippet = item
            .get("snippet")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let position = item
            .get("position")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or((idx as u64) + 1);
        let date_published = item
            .get("datePublishedDisplayText")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let mut body = snippet.to_string();
        if !date_published.is_empty() {
            if !body.is_empty() {
                body.push('\n');
            }
            body.push_str("发布时间：");
            body.push_str(date_published);
        }
        if body.is_empty() || body == "(无数据)" {
            continue;
        }
        let title = if name.is_empty() {
            format!("搜索结果 {position}")
        } else {
            name.to_string()
        };
        let ref_id = semantic_ref_id("", "news");
        let text = if body.starts_with(&title) {
            format!("{} {body}", ref_tag(&ref_id))
        } else {
            format!("{} {title}\n{body}", ref_tag(&ref_id))
        };
        blocks.push(text);
    }
    if blocks.is_empty() {
        "(无搜索结果)".to_string()
    } else {
        blocks.join("\n\n")
    }
}

#[cfg(test)]
mod tests {
    use super::abbreviate_en_name;
    use super::is_insufficient_balance_response;
    use super::render_financial_response;
    use pretty_assertions::assert_eq;

    #[test]
    fn abbreviate_matches_source_rule() {
        assert_eq!(abbreviate_en_name("Top10ShareHolders"), "t10s".to_string());
        assert_eq!(abbreviate_en_name("stock"), "stoc".to_string());
        assert_eq!(abbreviate_en_name(""), "".to_string());
    }

    #[test]
    fn insufficient_balance_detected() {
        assert!(is_insufficient_balance_response(
            r#"{"code":100019,"message":"余额不足"}"#
        ));
        // string 编码 code 同样命中。
        assert!(is_insufficient_balance_response(
            r#"{"code":"100019","message":"余额不足,请及时充值"}"#
        ));
        // message 兜底：聚粒不足 / 英文变体。
        assert!(is_insufficient_balance_response(
            r#"{"code":0,"message":"聚粒不足，请充值"}"#
        ));
        assert!(is_insufficient_balance_response(
            r#"{"code":402,"message":"insufficient balance, please recharge"}"#
        ));
    }

    #[test]
    fn insufficient_balance_rejects_normal_data_with_100019_substring() {
        // 工商数字字段含 100019 子串：非欠费结构不得误判。
        assert!(!is_insufficient_balance_response(
            r#"{"data":[{"reg_capital":"100019万元"}]}"#
        ));
        assert!(!is_insufficient_balance_response("not json at all"));
    }

    #[test]
    fn empty_data_returns_no_data_text() {
        let v = serde_json::json!({"data": []});
        assert_eq!(
            render_financial_response(&v, "JY-FinQuery"),
            "(无数据返回)".to_string()
        );
    }
}
