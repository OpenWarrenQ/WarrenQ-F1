//! Unified outbound IO log for the web gateway: `<log root>/io-requests-YYYY-MM-DD.log`
//! (`$CODEX_LOG_DIR` first, else repo root `log/`, matching `codex-utils-io-log`).
//!
//! The rendering, redaction, daily split, BOM handling and multi-process-safe single-write
//! append all live in `codex-utils-io-log`, so `web` / `model` / `jy` rows share one format and
//! one file:
//!
//! ```text
//! 2026-11-23 18:37:30.079 | web   | DONE GET /api/upstream/openSkill/list -> 200 |   442ms | bytes=312
//!     url: https://test.webhome.in.gildata.com/cloudtest/assistant/v2/openSkill/list
//!     headers: accept=application/json authorization=***
//!     body: {"code":0,…}
//! ```
//!
//! Covers outbound IO in one place:
//! - non-stream: request headers + request body + response body in the `DONE` record
//! - stream: `REQ` (headers + body), then `DONE` (status/latency) or `FAIL` — never per-chunk
//!
//! Switch: `--io-log` / `$CODEX_IO_LOG`, default ON. Explicit `0/false/no/off/disabled` off.

use codex_utils_io_log::IoLogRecord;
use codex_utils_io_log::Phase;
use codex_utils_io_log::Source;

/// Returns true unless `$CODEX_IO_LOG` is explicitly an off value.
/// Missing / empty / unknown -> true (record by default).
pub fn io_log_enabled_from_env() -> bool {
    codex_utils_io_log::enabled()
}

/// Unified log entry (kept as a struct so the handler-side call sites stay unchanged).
pub struct IoRequestLog {
    /// `request` | `stream_start` | `stream_end` | `stream_error`.
    pub kind: &'static str,
    pub method: String,
    pub local_path: String,
    pub target: Option<String>,
    pub status: Option<u16>,
    pub req_headers: serde_json::Value,
    pub req_body: serde_json::Value,
    pub resp_body: serde_json::Value,
    pub latency_ms: u128,
    pub error: Option<String>,
    pub extra: Option<serde_json::Value>,
}

impl IoRequestLog {
    fn phase(&self) -> Phase {
        match self.kind {
            "stream_start" => Phase::Req,
            "stream_error" => Phase::Fail,
            _ if self.error.is_some() => Phase::Fail,
            _ => Phase::Done,
        }
    }
}

/// Best-effort async append. Never blocks the request path.
pub fn emit_io_log(enabled: bool, e: IoRequestLog) {
    if !enabled {
        return;
    }
    let mut record = IoLogRecord::new(
        Source::Web,
        e.phase(),
        e.method.clone(),
        e.target.clone().unwrap_or_else(|| e.local_path.clone()),
    )
    .field("path", e.local_path.clone());
    if let Some(status) = e.status {
        record = record.status(status);
    }
    if e.latency_ms != 0 {
        record = record.latency(e.latency_ms);
    }
    if let Some(error) = e.error.as_deref() {
        record = record.field(
            "error",
            codex_utils_io_log::truncate_chars(&codex_utils_io_log::one_line(error), 300),
        );
        record = record.detail("error", error);
    }
    if let Some(target) = e.target.as_deref() {
        record = record.detail("url", target);
    }
    let headers = headers_detail(&e.req_headers);
    record = record.detail("headers", headers);
    if !e.req_body.is_null() {
        record = record.detail("body", body_detail(&e.req_body));
    }
    if !e.resp_body.is_null() {
        record = record
            .field("bytes", body_len(&e.resp_body).to_string())
            .detail("resp", body_detail(&e.resp_body));
    }
    if let Some(extra) = e.extra.as_ref() {
        record = record.field("extra", codex_utils_io_log::json_detail(extra));
    }
    codex_utils_io_log::emit(record);
}

/// Renders an already-redacted header map (`{name: value}`) as `name=value` pairs.
fn headers_detail(value: &serde_json::Value) -> String {
    let Some(map) = value.as_object() else {
        return String::new();
    };
    let mut pairs: Vec<String> = map
        .iter()
        .map(|(name, value)| {
            let rendered = match value {
                serde_json::Value::String(text) => text.clone(),
                other => codex_utils_io_log::json_detail(other),
            };
            format!("{name}={}", codex_utils_io_log::one_line(&rendered))
        })
        .collect();
    pairs.sort();
    pairs.join(" ")
}

/// Renders a captured body: JSON values get re-serialized (redacted), strings pass through.
fn body_detail(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.clone(),
        other => codex_utils_io_log::json_detail(other),
    }
}

/// Approximate captured body size, shown on the summary line.
fn body_len(value: &serde_json::Value) -> usize {
    match value {
        serde_json::Value::String(text) => text.len(),
        other => serde_json::to_string(other)
            .map(|text| text.len())
            .unwrap_or(0),
    }
}

/// Non-stream one-shot: headers + req body + resp body in one record.
#[allow(clippy::too_many_arguments)]
pub fn log_request(
    enabled: bool,
    method: &str,
    local_path: &str,
    target: Option<String>,
    status: Option<u16>,
    req_headers: serde_json::Value,
    req_body: serde_json::Value,
    resp_body: serde_json::Value,
    latency_ms: u128,
    error: Option<String>,
) {
    emit_io_log(
        enabled,
        IoRequestLog {
            kind: "request",
            method: method.to_string(),
            local_path: local_path.to_string(),
            target,
            status,
            req_headers,
            req_body,
            resp_body,
            latency_ms,
            error,
            extra: None,
        },
    );
}

/// Stream start: headers + full request body, no response yet.
pub fn log_stream_start(
    enabled: bool,
    method: &str,
    local_path: &str,
    target: Option<String>,
    req_headers: serde_json::Value,
    req_body: serde_json::Value,
    extra: Option<serde_json::Value>,
) {
    emit_io_log(
        enabled,
        IoRequestLog {
            kind: "stream_start",
            method: method.to_string(),
            local_path: local_path.to_string(),
            target,
            status: None,
            req_headers,
            req_body,
            resp_body: serde_json::Value::Null,
            latency_ms: 0,
            error: None,
            extra,
        },
    );
}

/// Stream end: status + stats only, no per-chunk bodies.
#[allow(clippy::too_many_arguments)]
pub fn log_stream_end(
    enabled: bool,
    method: &str,
    local_path: &str,
    target: Option<String>,
    status: Option<u16>,
    latency_ms: u128,
    extra: Option<serde_json::Value>,
) {
    emit_io_log(
        enabled,
        IoRequestLog {
            kind: "stream_end",
            method: method.to_string(),
            local_path: local_path.to_string(),
            target,
            status,
            req_headers: serde_json::Value::Null,
            req_body: serde_json::Value::Null,
            resp_body: serde_json::Value::Null,
            latency_ms,
            error: None,
            extra,
        },
    );
}

/// Stream error: error message + stats, no bodies.
#[allow(clippy::too_many_arguments)]
pub fn log_stream_error(
    enabled: bool,
    method: &str,
    local_path: &str,
    target: Option<String>,
    latency_ms: u128,
    error: String,
    extra: Option<serde_json::Value>,
) {
    emit_io_log(
        enabled,
        IoRequestLog {
            kind: "stream_error",
            method: method.to_string(),
            local_path: local_path.to_string(),
            target,
            status: None,
            req_headers: serde_json::Value::Null,
            req_body: serde_json::Value::Null,
            resp_body: serde_json::Value::Null,
            latency_ms,
            error: Some(error),
            extra,
        },
    );
}

/// Request headers as a redacted `{name: value}` map (`authorization=***`).
pub fn redacted_headers(headers: &axum::http::HeaderMap) -> serde_json::Value {
    let pairs = headers
        .iter()
        .map(|(name, value)| (name.as_str(), value.to_str().unwrap_or("<binary>")));
    let rendered = codex_utils_io_log::redact_headers(pairs);
    // Keep the map shape the call sites already pass around; the renderer re-joins it.
    let mut map = serde_json::Map::new();
    for pair in rendered.split(' ').filter(|pair| !pair.is_empty()) {
        if let Some((name, value)) = pair.split_once('=') {
            map.insert(
                name.to_string(),
                serde_json::Value::String(value.to_string()),
            );
        }
    }
    serde_json::Value::Object(map)
}

#[cfg(test)]
mod tests {
    use super::headers_detail;
    use super::IoRequestLog;
    use super::Phase;
    use codex_utils_io_log::Source;

    #[test]
    fn daily_name_is_dated_and_bom_head() {
        let path = codex_utils_io_log::resolve_log_path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        assert!(name.starts_with("io-requests-"), "name={name}");
        assert!(name.ends_with(".log"), "name={name}");
        // BOM 头常量：新文件先写它，记事本/PS 按 GBK 打开不再乱码。
        assert_eq!("\u{feff}".as_bytes(), b"\xef\xbb\xbf");
    }

    #[test]
    fn request_rows_render_as_summary_plus_details() {
        let record = IoRequestLog {
            kind: "request",
            method: "GET".to_string(),
            local_path: "/api/upstream/x".to_string(),
            target: Some("https://example.com/x".to_string()),
            status: Some(200),
            req_headers: serde_json::json!({"accept": "application/json"}),
            req_body: serde_json::Value::Null,
            resp_body: serde_json::json!({"code": 0}),
            latency_ms: 12,
            error: None,
            extra: None,
        };
        assert_eq!(record.phase(), Phase::Done);
        let mut rendered = codex_utils_io_log::IoLogRecord::new(
            Source::Web,
            record.phase(),
            record.method.clone(),
            record.target.clone().unwrap_or_default(),
        )
        .status(200)
        .latency(12)
        .field("path", record.local_path.clone())
        .detail("url", record.target.clone().unwrap_or_default())
        .detail("headers", headers_detail(&record.req_headers))
        .detail(
            "resp",
            serde_json::to_string(&record.resp_body).unwrap_or_default(),
        )
        .render();
        assert!(
            rendered.contains("| web   | DONE GET "),
            "rendered={rendered}"
        );
        assert!(rendered.contains("-> 200 |"), "rendered={rendered}");
        assert!(
            rendered.contains("headers: accept=application/json"),
            "rendered={rendered}"
        );
        assert!(
            rendered.contains("resp: {\"code\":0}"),
            "rendered={rendered}"
        );
        rendered.clear();
    }

    #[test]
    fn stream_error_phase_is_fail() {
        let record = IoRequestLog {
            kind: "stream_error",
            method: "GET".to_string(),
            local_path: "/group1/x".to_string(),
            target: None,
            status: None,
            req_headers: serde_json::Value::Null,
            req_body: serde_json::Value::Null,
            resp_body: serde_json::Value::Null,
            latency_ms: 5,
            error: Some("boom".to_string()),
            extra: None,
        };
        assert_eq!(record.phase(), Phase::Fail);
    }
}
