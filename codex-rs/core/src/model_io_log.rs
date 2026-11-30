//! Unified IO log lines for `/responses` inference traffic.
//!
//! Every model request shows up as a `REQ` record plus a `DONE`/`FAIL` record in the same
//! `io-requests-YYYY-MM-DD.log` as the web-server forwarding rows, so one turn can be read
//! end-to-end in a single file. Each record keeps the full request path, the request headers,
//! the request body and the response body (truncated, sensitive values masked):
//!
//! ```text
//! 2026-11-23 18:37:30.079 | model | REQ  POST https://…/assistant/v2/responses ->   - |         - | thread=… turn=… model=… items=7 tools=12
//!     url: https://test.webhome.in.gildata.com/cloudtest/assistant/v2/responses
//!     headers: content-type=application/json x-client-request-id=… openai-beta=…
//!     body: {"model":"DeepSeek-V4.1-Flash","stream":true,"input":[…]}
//! 2026-11-23 18:37:31.004 | model | DONE POST https://…/assistant/v2/responses -> 200 |   892ms | thread=… turn=… event=complete ttft=613ms in=1024 out=310
//!     body: [{"type":"message","role":"assistant","content":[{"type":"output_text","text":"…"}]}]
//! ```
//!
//! Auth values never reach this module: the caller logs the headers it built, and the bearer
//! token is attached later by the auth provider, so only its presence is summarised.

use codex_protocol::protocol::TokenUsage;
use codex_utils_io_log::IoLogRecord;
use codex_utils_io_log::Phase;
use codex_utils_io_log::Source;
use serde_json::Value;

/// Short user text length kept in the `REQ` summary row.
const USER_TEXT_LIMIT: usize = 200;

/// Request identity, cloned per attempt so retries stay distinguishable.
#[derive(Clone, Debug)]
pub(crate) struct ModelIoLogContext {
    thread_id: String,
    turn_id: String,
    model: String,
    api_path: &'static str,
}

/// Everything a `REQ` record needs, grouped so the call site stays readable.
pub(crate) struct RequestLogInput<'a> {
    pub url: &'a str,
    pub headers: &'a http::HeaderMap,
    pub body: Option<&'a Value>,
    pub transport: &'a str,
    pub auth_attached: bool,
    pub input_items: usize,
    pub tools_present: bool,
    pub user_text: &'a str,
}

impl ModelIoLogContext {
    pub(crate) fn new(
        thread_id: impl Into<String>,
        turn_id: impl Into<String>,
        model: impl Into<String>,
        api_path: &'static str,
    ) -> Self {
        Self {
            thread_id: thread_id.into(),
            turn_id: turn_id.into(),
            model: model.into(),
            api_path,
        }
    }

    /// Identity fields repeated on every row of one request.
    fn identity(&self) -> Vec<(String, String)> {
        vec![
            ("thread".to_string(), self.thread_id.clone()),
            ("turn".to_string(), self.turn_id.clone()),
            ("model".to_string(), self.model.clone()),
        ]
    }

    fn record(&self, phase: Phase, target: &str) -> IoLogRecord {
        let mut record = IoLogRecord::new(Source::Model, phase, "POST", target);
        record.extra = self.identity();
        record
    }

    /// `REQ` record: full URL, request headers and request body, plus a short summary.
    pub(crate) fn log_request_started(&self, input: RequestLogInput<'_>) {
        codex_utils_io_log::emit(self.request_record(&input));
    }

    /// Builds the `REQ` record without emitting it (also used by tests to inspect the
    /// exact bytes that would land in the log file).
    pub(crate) fn request_record(&self, input: &RequestLogInput<'_>) -> IoLogRecord {
        let mut record = self
            .record(Phase::Req, input.url)
            .field("transport", input.transport)
            .field("auth", input.auth_attached.to_string())
            .field("items", input.input_items.to_string())
            .field("tools", input.tools_present.to_string())
            .field("api", self.api_path)
            .detail("url", input.url);
        let user_text = codex_utils_io_log::truncate_chars(
            &codex_utils_io_log::one_line(input.user_text),
            USER_TEXT_LIMIT,
        );
        if !user_text.is_empty() {
            record = record.field("user", format!("\"{user_text}\""));
        }
        let headers = codex_utils_io_log::redact_headers(
            input
                .headers
                .iter()
                .map(|(name, value)| (name.as_str(), value.to_str().unwrap_or("<binary>"))),
        );
        record = record.detail("headers", headers);
        if let Some(body) = input.body {
            record = record.detail("body", codex_utils_io_log::json_detail(body));
        }
        record
    }

    /// `DONE` record for a stream that opened (headers received, body still streaming).
    pub(crate) fn log_stream_opened(&self, url: &str, status: u16, latency_ms: u128) {
        codex_utils_io_log::emit(
            self.record(Phase::Done, url)
                .status(status)
                .latency(latency_ms)
                .field("event", "open")
                .detail("url", url),
        );
    }

    /// `FAIL` record: transport error or non-2xx, before any stream exists.
    pub(crate) fn log_failed(&self, url: &str, status: Option<u16>, latency_ms: u128, error: &str) {
        let mut record = self
            .record(Phase::Fail, url)
            .latency(latency_ms)
            .field(
                "error",
                codex_utils_io_log::truncate_chars(&codex_utils_io_log::one_line(error), 300),
            )
            .detail("url", url)
            .detail("error", error);
        if let Some(status) = status {
            record = record.status(status);
        }
        codex_utils_io_log::emit(record);
    }

    /// `DONE` record for a completed stream: total latency, TTFT, usage and the response body.
    pub(crate) fn log_stream_completed(
        &self,
        url: &str,
        latency_ms: u128,
        ttft_ms: Option<i64>,
        usage: Option<&TokenUsage>,
        response_id: &str,
        response_items: Option<&Value>,
    ) {
        let record =
            self.completed_record(url, latency_ms, ttft_ms, usage, response_id, response_items);
        codex_utils_io_log::emit(record);
    }

    /// Builds the completed `DONE` record without emitting it (test seam).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn completed_record(
        &self,
        url: &str,
        latency_ms: u128,
        ttft_ms: Option<i64>,
        usage: Option<&TokenUsage>,
        response_id: &str,
        response_items: Option<&Value>,
    ) -> IoLogRecord {
        let mut record = self
            .record(Phase::Done, url)
            .status(200)
            .latency(latency_ms)
            .field("event", "complete")
            .field(
                "ttft",
                ttft_ms.map(|ttft| format!("{ttft}ms")).unwrap_or_default(),
            );
        if let Some(usage) = usage {
            record = record
                .field("in", usage.input_tokens.to_string())
                .field("out", usage.output_tokens.to_string());
        }
        record = record.field("response", response_id).detail("url", url);
        if let Some(items) = response_items {
            record = record.detail("body", codex_utils_io_log::json_detail(items));
        }
        record
    }

    /// `FAIL` record for a stream that broke after opening.
    pub(crate) fn log_stream_failed(&self, url: &str, latency_ms: u128, error: &str) {
        codex_utils_io_log::emit(
            self.record(Phase::Fail, url)
                .latency(latency_ms)
                .field("event", "stream")
                .field(
                    "error",
                    codex_utils_io_log::truncate_chars(&codex_utils_io_log::one_line(error), 300),
                )
                .detail("url", url)
                .detail("error", error),
        );
    }
}

/// Live stream handle: turns `map_response_stream` milestones into `DONE` / `FAIL` records.
///
/// Keeping the elapsed clock inside the handle means the completion row reports the whole
/// logical request (send → `response.completed`), not just the time to first byte.
#[derive(Clone, Debug)]
pub(crate) struct StreamIoLog {
    ctx: ModelIoLogContext,
    url: String,
    started: std::time::Instant,
}

impl StreamIoLog {
    pub(crate) fn new(ctx: ModelIoLogContext, url: impl Into<String>) -> Self {
        Self {
            ctx,
            url: url.into(),
            started: std::time::Instant::now(),
        }
    }

    /// `DONE` record with TTFT / usage / response body once the upstream stream completes.
    pub(crate) fn completed(
        &self,
        ttft_ms: Option<i64>,
        usage: Option<&TokenUsage>,
        response_id: &str,
        response_items: Option<&Value>,
    ) {
        self.ctx.log_stream_completed(
            &self.url,
            self.started.elapsed().as_millis(),
            ttft_ms,
            usage,
            response_id,
            response_items,
        );
    }

    /// `FAIL` record for a stream that broke mid-flight.
    pub(crate) fn failed(&self, error: &str) {
        self.ctx
            .log_stream_failed(&self.url, self.started.elapsed().as_millis(), error);
    }
}

#[cfg(test)]
mod tests {
    use super::ModelIoLogContext;
    use serde_json::json;

    #[test]
    fn request_record_carries_url_headers_and_body() {
        let ctx = ModelIoLogContext::new("thread-1", "turn-1", "DeepSeek-V4.1-Flash", "/responses");
        let headers = http::HeaderMap::from_iter([
            (
                http::header::CONTENT_TYPE,
                http::HeaderValue::from_static("application/json"),
            ),
            (
                http::HeaderName::from_static("x-client-request-id"),
                http::HeaderValue::from_static("thread-1"),
            ),
        ]);
        let body = json!({"model": "m", "apiKey": "sk-secret", "input": []});
        // Build the same record the emitter would write, then assert its shape.
        let mut record = ctx.record(
            codex_utils_io_log::Phase::Req,
            "https://example.com/assistant/v2/responses",
        );
        record = record
            .field("auth", "true")
            .detail("url", "https://example.com/assistant/v2/responses")
            .detail(
                "headers",
                codex_utils_io_log::redact_headers(
                    headers
                        .iter()
                        .map(|(name, value)| (name.as_str(), value.to_str().unwrap_or(""))),
                ),
            )
            .detail("body", codex_utils_io_log::json_detail(&body));
        let block = record.render();
        assert!(block.contains("| model | REQ "), "block={block}");
        assert!(
            block.contains("url: https://example.com/assistant/v2/responses"),
            "block={block}"
        );
        assert!(
            block.contains("headers: content-type=application/json x-client-request-id=thread-1"),
            "block={block}"
        );
        assert!(block.contains("body: "), "block={block}");
        // Secrets are masked, the rest of the body is kept.
        assert!(!block.contains("sk-secret"), "block={block}");
        assert!(block.contains("\"model\":\"m\""), "block={block}");
    }

    /// End-to-end: build real records, append them through the real writer, and assert the
    /// bytes that actually land on disk (this is the shape users read in `log/io-requests-*.log`).
    #[test]
    fn records_land_on_disk_as_summary_plus_details() {
        let dir = std::env::temp_dir().join(format!("model-io-log-e2e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("io-requests-2026-11-24.log");
        let ctx =
            ModelIoLogContext::new("01a2075a", "01a207fb", "DeepSeek-V4.1-Flash", "/responses");

        let headers = http::HeaderMap::from_iter([
            (
                http::header::CONTENT_TYPE,
                http::HeaderValue::from_static("application/json"),
            ),
            (
                http::header::AUTHORIZATION,
                http::HeaderValue::from_static("Bearer secret-token"),
            ),
        ]);
        let body = json!({
            "model": "DeepSeek-V4.1-Flash",
            "stream": true,
            "input": [{"type": "message", "role": "user", "content": "中东局势"}],
        });
        let request_record = ctx.request_record(&crate::model_io_log::RequestLogInput {
            url: "https://test.webhome.in.gildata.com/cloudtest/assistant/v2/responses",
            headers: &headers,
            body: Some(&body),
            transport: "responses_http",
            auth_attached: true,
            input_items: 7,
            tools_present: true,
            user_text: "中东局势",
        });
        codex_utils_io_log::append_block_to(&path, &request_record.render());

        let usage = codex_protocol::protocol::TokenUsage {
            input_tokens: 1024,
            cached_input_tokens: 0,
            cache_write_input_tokens: 0,
            output_tokens: 310,
            reasoning_output_tokens: 0,
            total_tokens: 1334,
            codex_rollout_budget_units: None,
        };
        let response_items = json!([
            {"type": "message", "role": "assistant", "content": "可以从三个角度看"}
        ]);
        let done_record = ctx.completed_record(
            "https://test.webhome.in.gildata.com/cloudtest/assistant/v2/responses",
            892,
            Some(613),
            Some(&usage),
            "resp_123",
            Some(&response_items),
        );
        codex_utils_io_log::append_block_to(&path, &done_record.render());

        let raw = std::fs::read(&path).expect("log written");
        assert_eq!(&raw[..3], "\u{feff}".as_bytes(), "single bom head");
        let text = String::from_utf8(raw[3..].to_vec()).expect("utf-8");
        let lines: Vec<&str> = text.trim_end_matches('\n').split('\n').collect();
        // REQ = summary + url + headers + body (4 lines); DONE = summary + url + body (3 lines).
        assert_eq!(lines.len(), 7, "text={text}");

        // REQ record
        assert!(lines[0].contains("| model | REQ  POST "), "text={text}");
        assert!(lines[0].contains("thread=01a2075a"), "text={text}");
        assert!(
            lines[0].contains("model=DeepSeek-V4.1-Flash"),
            "text={text}"
        );
        assert!(
            lines[1].contains(
                "url: https://test.webhome.in.gildata.com/cloudtest/assistant/v2/responses"
            ),
            "text={text}"
        );
        assert!(lines[2].starts_with("    headers: "), "text={text}");
        assert!(lines[2].contains("authorization=***"), "text={text}");
        assert!(!text.contains("secret-token"), "token leaked: {text}");
        assert!(lines[3].starts_with("    body: "), "text={text}");
        assert!(lines[3].contains("中东局势"), "text={text}");

        // DONE record
        assert!(lines[4].contains("| model | DONE POST "), "text={text}");
        assert!(lines[4].contains("-> 200 |"), "text={text}");
        assert!(lines[4].contains("892ms"), "text={text}");
        assert!(lines[4].contains("ttft=613ms"), "text={text}");
        assert!(lines[4].contains("in=1024 out=310"), "text={text}");
        assert!(lines[4].contains("response=resp_123"), "text={text}");
        assert!(lines[6].starts_with("    body: "), "text={text}");
        assert!(lines[6].contains("可以从三个角度看"), "text={text}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn identity_fields_are_repeated_on_every_row() {
        let ctx = ModelIoLogContext::new("thread-1", "turn-1", "DeepSeek-V4.1-Flash", "/responses");
        let record = ctx.record(
            codex_utils_io_log::Phase::Req,
            "https://example.com/responses",
        );
        let line = record.render();
        assert!(line.contains("thread=thread-1"), "line={line}");
        assert!(line.contains("turn=turn-1"), "line={line}");
        assert!(line.contains("model=DeepSeek-V4.1-Flash"), "line={line}");
    }
}
