//! 对话标题生成：首问超过阈值时用**当前模型**产出短标题并落库。
//!
//! 行为对齐上游 TUI（`codex-rs/tui/src/app/thread_title.rs`）的协议路径，差异有两点：
//! - 模型固定用该 thread 自己的 `model`/`modelProvider`（不引入 `gpt-5.6-luna` 优先分支）；
//! - 触发条件是**首问字符数 > [`TITLE_MIN_CHARS`]**，不是"有没有名字"。
//!
//! 流程（全部走 app-server 公共 RPC，不新增协议）：
//! 1. `thread/read` 取 `name`/`model`/`modelProvider`/`cwd`；非空名字直接跳过（不覆盖手改名）。
//! 2. `thread/start{ephemeral:true, threadSource:"feature:thread_title"}` 起隐藏线程：
//!    工具全禁（`config` 覆盖）、read-only、空 workspace roots，防 transcript 注入提权。
//! 3. `turn/start{outputSchema:{title}, effort:"low"}` 走结构化输出。
//! 4. 等 `turn/completed` 抽 `agentMessage` → 归一化 → `thread/name/set`。
//! 5. `thread/unsubscribe` 收尾（ephemeral 不落库，但连接侧仍需解绑）。
//!
//! 失败一律静默降级（标题回落 `preview` 首问原文），不打断对话。

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde_json::{json, Value};

use crate::gateway::upstream::{extract_agent_text, UpstreamConn};
use crate::infra::model_provider::ModelRef;
use crate::infra::state::AppState;

/// 首问短于等于该字符数时不调模型：原文本身已够读，省一次调用。
pub const TITLE_MIN_CHARS: usize = 30;
/// 生成标题的最大字符数（与 TUI `THREAD_TITLE_MAX_CHARS` 一致）。
pub const TITLE_MAX_CHARS: usize = 36;
/// 送进 prompt 的首问预算（按 UTF-8 字节，文本层原值 960）。
const PROMPT_MAX_BYTES: usize = 960;
/// 等待目标 turn 完成的上限。
const TURN_TIMEOUT: Duration = Duration::from_secs(60);
/// 同时进行的标题生成上限（防批量场景打爆上游）。
const MAX_INFLIGHT: usize = 4;

#[derive(Default)]
pub struct TitleGenerator {
    inflight: Mutex<HashSet<String>>,
}

struct TitleRequest<'a> {
    inflight: &'a Mutex<HashSet<String>>,
    thread_id: &'a str,
}

impl Drop for TitleRequest<'_> {
    fn drop(&mut self) {
        self.inflight
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(self.thread_id);
    }
}

impl TitleGenerator {
    pub async fn generate(
        &self,
        upstream_ws: &str,
        thread_id: &str,
        explicit_text: Option<&str>,
        min_chars: usize,
        model: Option<&ModelRef>,
    ) -> Result<TitleOutcome, String> {
        if explicit_text.is_some_and(|text| !needs_generated_title(text, min_chars)) {
            return Ok(TitleOutcome::SkippedShort);
        }
        {
            let mut inflight = self
                .inflight
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if inflight.contains(thread_id) {
                return Ok(TitleOutcome::SkippedInflight);
            }
            if inflight.len() >= MAX_INFLIGHT {
                return Ok(TitleOutcome::SkippedBusy);
            }
            inflight.insert(thread_id.to_string());
        }
        let _request = TitleRequest {
            inflight: &self.inflight,
            thread_id,
        };
        run_title_flow(upstream_ws, thread_id, explicit_text, min_chars, model).await
    }
}

/// 生成结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TitleOutcome {
    /// 已写入（`name` 为落库后的标题）。
    Applied(String),
    /// 首问不足阈值，未调用模型。
    SkippedShort,
    /// 已有自定义名字，不覆盖。
    SkippedNamed,
    /// 并发生成数达上限。
    SkippedBusy,
    /// 同一 thread 已有请求在跑。
    SkippedInflight,
}

impl TitleOutcome {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Applied(_) => "applied",
            Self::SkippedShort => "skipped_short",
            Self::SkippedNamed => "skipped_named",
            Self::SkippedBusy => "skipped_busy",
            Self::SkippedInflight => "skipped_inflight",
        }
    }
}

/// 标题指令（照抄 TUI `thread_title_instructions`，只保留与语言无关的纯约束）。
fn title_instructions() -> String {
    format!(
        "Generate a concise, single-line task title of at most {TITLE_MAX_CHARS} characters \
         and under five words where possible. Start with an imperative verb. \
         Capitalize only the first word unless the user's language, proper nouns, \
         acronyms, or code terms require otherwise. Preserve ticket references exactly. \
         Write in the user's language. Do not use quotes, markdown, or trailing punctuation. \
         Do not answer the request."
    )
}

/// 结构化输出 schema：只允许一个 1..=36 字符的 `title`。
fn output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "title": {
                "type": "string",
                "minLength": 1,
                "maxLength": TITLE_MAX_CHARS,
            },
        },
        "required": ["title"],
        "additionalProperties": false,
    })
}

/// 组装 prompt：指令 + 首问（按 UTF-8 边界截断，不切半个字符）。
pub fn build_prompt(user_message: &str) -> String {
    let instructions = title_instructions();
    let prefix = format!("{instructions}\n\nUser prompt:\n");
    let remaining = PROMPT_MAX_BYTES.saturating_sub(prefix.len());
    let body = user_message
        .trim()
        .char_indices()
        .take_while(|(index, ch)| index + ch.len_utf8() <= remaining)
        .map(|(_, ch)| ch)
        .collect::<String>();
    format!("{prefix}{body}")
}

/// 归一化模型返回：剥引号 → 压空白 → 去尾标点 → 截断。
///
/// 输入可以是结构化输出的 JSON（`{"title": "..."}`），也可以是裸文本（模型未遵守 schema 时）。
pub fn normalize_title(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let candidate = if trimmed.starts_with('{') {
        serde_json::from_str::<Value>(trimmed)
            .ok()
            .and_then(|v| v.get("title").and_then(Value::as_str).map(str::to_string))?
    } else {
        trimmed.to_string()
    };
    let normalized = candidate
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '`' | '“' | '”' | '‘' | '’'))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches(['.', '?', '!', '。', '？', '！'])
        .trim()
        .to_string();
    if normalized.is_empty() {
        return None;
    }
    Some(normalized.chars().take(TITLE_MAX_CHARS).collect())
}

/// 首问是否值得调模型（按字符数，非字节数）。
pub fn needs_generated_title(user_message: &str, min_chars: usize) -> bool {
    user_message.trim().chars().count() > min_chars
}

/// 把 composer 结构化标签还原成人类可读文本（对 `composerTags.ts:stripComposerTags`）。
///
/// 输入框把技能/文件/专家序列化成 `[skill key=".." name=".." meta="{...}"/]`，
/// 这段文本会原样进 `preview`。不剥离的话，960 字节 prompt 预算大半被 meta JSON 吃掉，
/// 模型只看到一堆属性而不是用户真正问的话。
///
/// 只做一层：找到 `[skill|file|expert ... /]` 片段，取其中的 `name`（回退 `path`/`key`/`id`），
/// 替换为 `@name`；其余文本原样保留。
pub fn strip_composer_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        // 只在遇到可能的标签起始时尝试匹配：[skill / [file / [expert
        let kind_len = if bytes[i] == b'[' {
            tag_kind_len(&text[i..])
        } else {
            None
        };
        if let Some(kind_len) = kind_len {
            let body_start = i + kind_len;
            if let Some(close_rel) = text[body_start..].find("/]") {
                let close = body_start + close_rel;
                let attrs = &text[body_start..close];
                let name = attr_value(attrs, "name")
                    .or_else(|| attr_value(attrs, "path"))
                    .or_else(|| attr_value(attrs, "key"))
                    .or_else(|| attr_value(attrs, "id"));
                if let Some(name) = name.filter(|n| !n.is_empty()) {
                    out.push('@');
                    out.push_str(&name);
                }
                i = close + 2;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap_or('\u{0}');
        out.push(if ch == '\u{00A0}' { ' ' } else { ch });
        i += ch.len_utf8();
    }
    out
}

/// 若 `s` 以 `[skill` / `[file` / `[expert` + 边界开头，返回该前缀长度。
fn tag_kind_len(s: &str) -> Option<usize> {
    for kind in ["[skill", "[file", "[expert"] {
        let Some(rest) = s.strip_prefix(kind) else {
            continue;
        };
        let mut chars = rest.chars();
        let boundary = match chars.next() {
            None => true,
            Some(ch) => ch.is_whitespace() || ch == '/',
        };
        if boundary {
            return Some(kind.len());
        }
    }
    None
}

/// 从属性串里取 `key="value"`（value 支持 `\"` 转义，够 composer 序列化用）。
fn attr_value(attrs: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let start = attrs.find(&needle)? + needle.len();
    let mut value = String::new();
    let mut chars = attrs[start..].chars();
    while let Some(ch) = chars.next() {
        match ch {
            '\\' => {
                if let Some(escaped) = chars.next() {
                    value.push(escaped);
                }
            }
            '"' => return Some(value),
            other => value.push(other),
        }
    }
    None
}

/// 生成标题所需的目标 thread 信息（`thread/read` 抽取）。
#[derive(Debug, Clone)]
pub struct TargetThread {
    pub id: String,
    pub name: Option<String>,
    /// 首问原文（不传显式文本时用它做阈值判断与 prompt 输入）。
    pub preview: Option<String>,
    pub model: Option<String>,
    pub model_provider: Option<String>,
    pub cwd: Option<String>,
}

impl TargetThread {
    /// 从 `thread/read` 的 `result.thread` 解析（camelCase 线形）。
    pub fn from_read_result(result: &Value) -> Option<Self> {
        let thread = result.get("thread")?;
        let id = thread.get("id").and_then(Value::as_str)?.to_string();
        let non_empty = |v: Option<&Value>| {
            v.and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        Some(Self {
            id,
            name: non_empty(thread.get("name")),
            preview: non_empty(thread.get("preview")),
            model: non_empty(thread.get("model")),
            model_provider: non_empty(thread.get("modelProvider")),
            cwd: non_empty(thread.get("cwd")),
        })
    }
}

/// 只读工具全部关掉的 `config` 覆盖（对齐 TUI `start_temporary_thread`）。
///
/// 目的：标题 prompt 里可能带用户原文（不可信），必须确保隐藏线程没有工具/环境/搜索可放大。
fn locked_down_config() -> Value {
    let off = json!(false);
    json!({
        "features.apps": off,
        "features.code_mode": off,
        "features.code_mode_only": off,
        "features.context_management": off,
        "features.current_time_reminder": off,
        "features.deferred_executor": off,
        "features.enable_fanout": off,
        "features.goals": off,
        "features.hooks": off,
        "features.image_generation": off,
        "features.memories": off,
        "features.multi_agent": off,
        "features.multi_agent_v2": off,
        "features.plugins": off,
        "features.request_permissions_tool": off,
        "features.shell_snapshot": off,
        "features.shell_tool": off,
        "features.standalone_web_search": off,
        "features.token_budget": off,
        "features.tool_suggest": off,
        "features.unified_exec": off,
        "features.view_image": off,
        "cloud.skills.enabled": off,
        "skills.include_instructions": off,
        "tools.experimental_request_user_input.enabled": off,
        "tools.update_plan.enabled": off,
        "web_search": json!("disabled"),
    })
}

/// 生成标题的主流程。
///
/// `user_message` 由调用方给出（前端首问原文，未含 composer 标签）。返回 `Err` 只表示
/// 链路失败；调用方应视为静默降级，不要回给用户。
pub async fn generate_for_thread(
    upstream_ws: &str,
    target: &TargetThread,
    user_message: &str,
) -> Result<TitleOutcome, String> {
    let mut conn = UpstreamConn::connect(
        upstream_ws,
        "xiaoq-web-title",
        /*experimental_api*/ true,
    )
    .await?;

    // 1) 起隐藏 ephemeral 线程：模型/提供商/cwd 全跟随源线程，工具全禁 + read-only。
    let mut start_params = json!({
        "ephemeral": true,
        "threadSource": "feature:thread_title",
        "sandbox": "read-only",
        "config": locked_down_config(),
    });
    if let Some(model) = &target.model {
        start_params["model"] = json!(model);
    }
    if let Some(provider) = &target.model_provider {
        start_params["modelProvider"] = json!(provider);
    }
    if let Some(cwd) = &target.cwd {
        start_params["cwd"] = json!(cwd);
    }
    let started = match conn.request("thread/start", start_params).await {
        Ok(v) => v,
        Err(e) => {
            conn.close().await;
            return Err(e);
        }
    };
    let Some(temp_id) = started
        .get("thread")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .map(str::to_string)
    else {
        conn.close().await;
        return Err("thread/start: missing thread.id".to_string());
    };

    // 2) 结构化 turn：只要 title 字段，effort 压低减少开销。
    let turn_params = json!({
        "threadId": temp_id,
        "input": [{ "type": "text", "text": build_prompt(user_message) }],
        "outputSchema": output_schema(),
        "effort": "low",
    });
    let turn_started = match conn.request("turn/start", turn_params).await {
        Ok(v) => v,
        Err(e) => {
            let _ = conn
                .request("thread/unsubscribe", json!({ "threadId": temp_id }))
                .await;
            conn.close().await;
            return Err(e);
        }
    };
    let temp_turn_id = turn_started
        .get("turn")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    // 3) 等该轮完成，抽 agentMessage。
    let turn = conn
        .wait_for_turn(&temp_id, &temp_turn_id, TURN_TIMEOUT)
        .await;
    let _ = conn
        .request("thread/unsubscribe", json!({ "threadId": temp_id }))
        .await;
    conn.close().await;

    let turn = turn?;
    let status = turn
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if status != "completed" {
        return Err(format!("title turn ended with status {status}"));
    }
    let Some(text) = extract_agent_text(&turn) else {
        return Err("title turn produced no agentMessage".to_string());
    };
    let Some(title) = normalize_title(&text) else {
        return Err("title normalization produced empty title".to_string());
    };

    // 4) 落库。落库前再读一次 name：生成期间用户可能已手动改名（生成较慢时是真实竞态）。
    let mut verify = UpstreamConn::connect(upstream_ws, "xiaoq-web-title", true).await?;
    let reread = verify
        .request(
            "thread/read",
            json!({ "threadId": target.id, "includeTurns": false }),
        )
        .await;
    let still_unnamed = reread
        .ok()
        .as_ref()
        .and_then(TargetThread::from_read_result)
        .is_some_and(|t| t.name.is_none());
    if !still_unnamed {
        verify.close().await;
        return Ok(TitleOutcome::SkippedNamed);
    }
    let written = verify
        .request(
            "thread/name/set",
            json!({ "threadId": target.id, "name": title }),
        )
        .await;
    verify.close().await;
    written?;
    Ok(TitleOutcome::Applied(title))
}

/// 读取目标 thread 的元信息（`thread/read` 薄封装，供 handler 复用连接）。
pub async fn read_target(conn: &mut UpstreamConn, thread_id: &str) -> Result<TargetThread, String> {
    let result = conn
        .request(
            "thread/read",
            json!({ "threadId": thread_id, "includeTurns": false }),
        )
        .await?;
    TargetThread::from_read_result(&result).ok_or_else(|| "thread/read: missing thread".to_string())
}

/// 从请求体里取首问文本（`{ "text": "..." }`，可缺省）。
pub fn user_message_from_body(body: Option<&Value>) -> Option<String> {
    body?
        .get("text")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// `POST /api/threads/{id}/title`。
///
/// 请求体可选 `{ "text": "<首问原文>" }`；不给则从 `thread/read` 的 `preview` 取
/// （`preview` 就是首问原文，见 `thread-store/src/local/read_thread.rs`）。
/// 语义是**一次性尝试**：
/// - 200 `{"status":"applied","title":"..."}`：已落库；
/// - 200 `{"status":"skipped_short"|"skipped_named"|"skipped_busy"|"skipped_inflight"}`：按规则跳过；
/// - 502：上游不可用或生成失败（前端静默忽略，标题回落首问原文）。
///
/// 不阻塞用户：前端 fire-and-forget 调用，标题落库时靠 `thread/name/updated`（或下次列表拉取）刷新。
pub async fn generate_thread_title(
    State(s): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<String>,
    body: Option<Json<Value>>,
) -> impl IntoResponse {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "unauthorized" })),
        )
            .into_response();
    }
    let explicit_text = user_message_from_body(body.as_ref().map(|Json(v)| v));

    let result = s
        .titles
        .generate(
            &s.upstream_ws,
            &thread_id,
            explicit_text.as_deref(),
            TITLE_MIN_CHARS,
            None,
        )
        .await;
    match result {
        Ok(outcome) => {
            let mut payload = serde_json::json!({ "status": outcome.as_str() });
            if let TitleOutcome::Applied(title) = &outcome {
                payload["title"] = serde_json::json!(title);
            }
            Json(payload).into_response()
        }
        Err(err) => {
            tracing::warn!("thread title generation failed for {thread_id}: {err}");
            (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": err })),
            )
                .into_response()
        }
    }
}

/// 读源线程 → 取首问 → 跳过判定 → 生成。
async fn run_title_flow(
    upstream_ws: &str,
    thread_id: &str,
    explicit_text: Option<&str>,
    min_chars: usize,
    model: Option<&ModelRef>,
) -> Result<TitleOutcome, String> {
    let mut conn = UpstreamConn::connect(
        upstream_ws,
        "xiaoq-web-title",
        /*experimental_api*/ true,
    )
    .await?;
    let target = read_target(&mut conn, thread_id).await;
    conn.close().await;
    let mut target = target?;
    if target.name.is_some() {
        return Ok(TitleOutcome::SkippedNamed);
    }
    // 无显式文本时用 preview（= 首问原文），先剥 composer 标签（否则 meta JSON 吃掉
    // 大半 prompt 预算），再判一次阈值。
    let raw = match explicit_text {
        Some(t) => t.to_string(),
        None => target.preview.clone().unwrap_or_default(),
    };
    let user_message = strip_composer_tags(&raw);
    if !needs_generated_title(&user_message, min_chars) {
        return Ok(TitleOutcome::SkippedShort);
    }
    if let Some(model) = model {
        target.model = Some(model.model.clone());
        target.model_provider = Some(model.provider.clone());
    }
    generate_for_thread(upstream_ws, &target, &user_message).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_question_skips_model() {
        assert!(!needs_generated_title("帮我看看这个", TITLE_MIN_CHARS));
        assert!(!needs_generated_title(
            &"字".repeat(TITLE_MIN_CHARS),
            TITLE_MIN_CHARS
        ));
    }

    #[test]
    fn long_question_triggers_model() {
        assert!(needs_generated_title(
            &"字".repeat(TITLE_MIN_CHARS + 1),
            TITLE_MIN_CHARS
        ));
    }

    #[test]
    fn char_count_not_byte_count() {
        // 30 个汉字 = 90 字节，但字符数只有 30 → 不触发（阈值按字数）。
        let msg = "字".repeat(TITLE_MIN_CHARS);
        assert_eq!(msg.len(), TITLE_MIN_CHARS * 3);
        assert!(!needs_generated_title(&msg, TITLE_MIN_CHARS));
    }

    #[test]
    fn normalize_strips_quotes_and_trailing_punctuation() {
        assert_eq!(
            normalize_title("  \"Fix the login form.\"  ").as_deref(),
            Some("Fix the login form")
        );
        assert_eq!(
            normalize_title("“修复登录表单？”").as_deref(),
            Some("修复登录表单")
        );
    }

    #[test]
    fn normalize_reads_structured_payload() {
        assert_eq!(
            normalize_title(r#"{"title":"Add retry to upload"}"#).as_deref(),
            Some("Add retry to upload")
        );
        assert_eq!(
            normalize_title(r#"{"other":"x"}"#).as_deref(),
            None,
            "缺少 title 字段应视为无效"
        );
    }

    #[test]
    fn normalize_caps_length() {
        let long = "a".repeat(TITLE_MAX_CHARS + 20);
        let out = normalize_title(&long).expect("title");
        assert_eq!(out.chars().count(), TITLE_MAX_CHARS);
    }

    #[test]
    fn normalize_rejects_empty() {
        assert_eq!(normalize_title("   ").as_deref(), None);
        assert_eq!(normalize_title("\"\"\"\"").as_deref(), None);
    }

    #[test]
    fn prompt_truncates_on_char_boundary() {
        let msg = "汉".repeat(2000);
        let prompt = build_prompt(&msg);
        assert!(
            prompt.len() <= PROMPT_MAX_BYTES,
            "prompt 超预算: {}",
            prompt.len()
        );
        // 截断后仍是完整 UTF-8（String 天然保证），且没把指令切掉。
        assert!(prompt.starts_with("Generate a concise"));
    }

    #[test]
    fn parses_target_thread_camel_case() {
        let result = json!({
            "thread": {
                "id": "t1",
                "name": "  ",
                "preview": "帮我分析一下这个季度的行业景气度",
                "model": "qwen3.8-flash",
                "modelProvider": "gildata",
                "cwd": "E:/ws",
            }
        });
        let t = TargetThread::from_read_result(&result).expect("thread");
        assert_eq!(t.id, "t1");
        assert_eq!(t.name, None, "空白名字应按未命名处理");
        assert_eq!(
            t.preview.as_deref(),
            Some("帮我分析一下这个季度的行业景气度"),
            "preview 是首问原文，缺省文本时作为标题输入"
        );
        assert_eq!(t.model.as_deref(), Some("qwen3.8-flash"));
        assert_eq!(t.model_provider.as_deref(), Some("gildata"));
    }

    #[test]
    fn locked_config_disables_tools() {
        let cfg = locked_down_config();
        assert_eq!(
            cfg.get("web_search").and_then(Value::as_str),
            Some("disabled")
        );
        assert_eq!(cfg.get("features.shell_tool"), Some(&json!(false)));
    }

    #[test]
    fn body_text_is_trimmed() {
        assert_eq!(
            user_message_from_body(Some(&json!({ "text": "  hi  " }))).as_deref(),
            Some("hi")
        );
        assert_eq!(
            user_message_from_body(Some(&json!({ "text": "   " }))),
            None
        );
        assert_eq!(user_message_from_body(Some(&json!({}))), None);
        assert_eq!(user_message_from_body(None), None, "缺省 body 不应报错");
    }

    #[test]
    fn strips_expert_tag_to_at_name() {
        let raw = "[expert id=\"wq-stock\" slug=\"wq-stock\" name=\"股票投资顾问专家\" meta=\"{\\\"a\\\":1}\"/]帮我看看这个专家能不能用";
        assert_eq!(
            strip_composer_tags(raw),
            "@股票投资顾问专家帮我看看这个专家能不能用"
        );
    }

    #[test]
    fn strips_skill_and_file_tags() {
        let raw =
            "[skill key=\"wq-sector\" name=\"行业速报\" meta=\"{\\\"k\\\":\\\"v\\\"}\"/] 出个报告";
        assert_eq!(strip_composer_tags(raw), "@行业速报 出个报告");
        // file 标签没有 name 时回退 path。
        let raw = "[file path=\"E:/ws/a.md\" meta=\"{}\"/] 看下这个";
        assert_eq!(strip_composer_tags(raw), "@E:/ws/a.md 看下这个");
    }

    #[test]
    fn keeps_plain_text_untouched() {
        assert_eq!(
            strip_composer_tags("普通问题，没有标签"),
            "普通问题，没有标签"
        );
        // 不是 composer 标签的方括号原样保留。
        assert_eq!(strip_composer_tags("[1,2,3] 数组"), "[1,2,3] 数组");
        assert_eq!(strip_composer_tags("[todo] 待办"), "[todo] 待办");
    }

    #[test]
    fn strip_makes_short_tagged_message_short() {
        // 带标签时 preview 很长，剥离后只剩短问题 → 不应触发模型。
        let raw = "[skill key=\"very-long-key\" name=\"x\" meta=\"{\\\"padding\\\":\\\"0123456789012345678901234567890123456789\\\"}\"/] 好";
        let stripped = strip_composer_tags(raw);
        assert!(!needs_generated_title(&stripped, TITLE_MIN_CHARS));
        assert!(
            needs_generated_title(raw, TITLE_MIN_CHARS),
            "原串够长，剥离后才短"
        );
    }
}
