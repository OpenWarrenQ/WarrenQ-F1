//! Unified outbound IO log, shared by every process in the stack.
//!
//! One record per outbound request, appended to `<log root>/io-requests-YYYY-MM-DD.log`
//! (local date). A record is a summary line plus an indented detail block holding the full
//! URL, the request headers, the request body and the response body, so `web` / `model` / `jy`
//! traffic can be read together, in the order it actually happened:
//!
//! ```text
//! 2026-11-23 18:37:30.079 | model | REQ  POST https://…/assistant/v2/responses ->   - |         - | thread=… turn=… model=DeepSeek-V4.1-Flash items=7 tools=12
//!     url: https://test.webhome.in.gildata.com/cloudtest/assistant/v2/responses
//!     headers: content-type=application/json authorization=*** x-client-request-id=…
//!     body: {"model":"DeepSeek-V4.1-Flash","stream":true,"input":[…]}
//! 2026-11-23 18:37:31.004 | model | DONE POST https://…/assistant/v2/responses -> 200 |   892ms | thread=… turn=… event=complete ttft=613ms in=1024 out=310
//!     body: 你的问题可以从三个角度看……
//! ```
//!
//! Design notes:
//! - **Multi-process safe**: the whole record (summary + detail block) is formatted in memory
//!   and written with a single `O_APPEND` write, so records from concurrent processes never
//!   interleave mid-line (an older writer emitted payload and `\n` separately, which produced
//!   merged lines in practice).
//! - **Same path rules as `web/server/src/infra/io_log.rs`**: `$CODEX_LOG_DIR` wins, otherwise
//!   the repo root `log/` (detected by `web/ui/package.json`, also for `web/server` cwd), so
//!   app-server and web-server keep landing in the same file.
//! - **BOM** is written only when the file does not exist yet (one `create_new` wins the race;
//!   a loser simply appends). Keeps Windows editors from decoding UTF-8 as GBK.
//! - **Secrets never land in the file**: [`redact_headers`] masks the sensitive header set and
//!   [`redact_json`] masks password/token-like JSON keys.
//! - Best effort: a log write never fails the request path.

use std::fmt::Write as _;
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;

use chrono::Local;
use serde_json::Value;

/// Default cap for a single body/detail value (chars). `0` disables the cap.
pub const DEFAULT_DETAIL_MAX_CHARS: usize = 20_000;

/// Header names whose values are replaced by `***`.
const SENSITIVE_HEADERS: [&str; 8] = [
    "authorization",
    "cookie",
    "set-cookie",
    "white-signature",
    "x-auth-token",
    "proxy-authorization",
    "x-api-key",
    "api-key",
];

/// JSON keys whose values are replaced by `***` (case-insensitive substring match).
const SENSITIVE_JSON_KEYS: [&str; 6] = [
    "password",
    "secret",
    "token",
    "apikey",
    "api_key",
    "authorization",
];

/// `REQ` / `DONE` / `FAIL` — what phase of a request the line describes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Phase {
    /// Request about to be sent.
    Req,
    /// Request finished successfully.
    Done,
    /// Request failed.
    Fail,
}

impl Phase {
    fn as_str(self) -> &'static str {
        match self {
            Phase::Req => "REQ ",
            Phase::Done => "DONE",
            Phase::Fail => "FAIL",
        }
    }
}

/// Which subsystem produced the record: `web` (web/server forwarding) / `model`
/// (`/responses` inference) / `jy` (JY native tools).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Source {
    Web,
    Model,
    Jy,
}

impl Source {
    fn as_str(self) -> &'static str {
        match self {
            Source::Web => "web",
            Source::Model => "model",
            Source::Jy => "jy",
        }
    }
}

/// One outbound IO record: summary fields + an ordered detail block.
#[derive(Clone, Debug)]
pub struct IoLogRecord {
    pub source: Source,
    pub phase: Phase,
    /// `POST` / `GET` … empty for rows that have no verb.
    pub method: String,
    /// Full request target: complete URL (path + query) whenever it is known.
    pub target: String,
    pub status: Option<u16>,
    /// Wall time from send to response (not filled for `Phase::Req`).
    pub latency_ms: Option<u128>,
    /// `key=value` extras appended after a ` | ` separator, in insertion order.
    pub extra: Vec<(String, String)>,
    /// Indented `key: value` lines (url / headers / body) written after the summary.
    pub details: Vec<(String, String)>,
}

impl IoLogRecord {
    pub fn new(
        source: Source,
        phase: Phase,
        method: impl Into<String>,
        target: impl Into<String>,
    ) -> Self {
        Self {
            source,
            phase,
            method: method.into(),
            target: target.into(),
            status: None,
            latency_ms: None,
            extra: Vec::new(),
            details: Vec::new(),
        }
    }

    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    pub fn latency(mut self, latency_ms: u128) -> Self {
        self.latency_ms = Some(latency_ms);
        self
    }

    /// Appends a `key=value` pair to the summary line. Empty values are skipped.
    pub fn field(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        let value = value.into();
        if !value.trim().is_empty() {
            self.extra.push((key.into(), value));
        }
        self
    }

    /// Appends a detail line. Empty values are skipped, long values are truncated.
    pub fn detail(mut self, label: impl Into<String>, value: impl Into<String>) -> Self {
        let value = value.into();
        if !value.trim().is_empty() {
            self.details.push((label.into(), value));
        }
        self
    }

    /// Renders the record as one summary line plus indented detail lines (no trailing newline).
    pub fn render(&self) -> String {
        let target = truncate_chars(&one_line(&self.target), 160);
        let verb = self.method.trim().to_ascii_uppercase();
        let head = if verb.is_empty() {
            target
        } else {
            format!("{verb} {target}")
        };
        let status = match self.status {
            Some(status) => status.to_string(),
            None => "-".to_string(),
        };
        let latency = match self.latency_ms {
            Some(ms) => format_duration_ms(ms),
            None => "-".to_string(),
        };
        let mut out = format!(
            "{} | {:<5} | {} {:<100} -> {:>3} | {:>8}",
            timestamp(),
            self.source.as_str(),
            self.phase.as_str(),
            head,
            status,
            latency,
        );
        if !self.extra.is_empty() {
            let extras = self
                .extra
                .iter()
                .map(|(key, value)| format!("{key}={value}"))
                .collect::<Vec<_>>()
                .join(" ");
            out.push_str(" | ");
            out.push_str(&extras);
        }
        let cap = detail_max_chars();
        for (label, value) in &self.details {
            out.push('\n');
            out.push_str("    ");
            out.push_str(label);
            out.push_str(": ");
            let _ = write!(
                out,
                "{}",
                truncate_chars(&one_line_keep_newlines(value), cap)
            );
        }
        out
    }
}

/// Appends one record. Never blocks the request path: the write is handed to a background
/// task that opens the file in append mode.
pub fn emit(record: IoLogRecord) {
    if !enabled() {
        return;
    }
    let block = record.render();
    // A current-thread runtime (or no runtime at all, e.g. a sync test) must still log.
    match tokio::runtime::Handle::try_current() {
        Ok(handle) => {
            handle.spawn(async move {
                append_block(&block).await;
            });
        }
        Err(_) => append_block_blocking(&block),
    }
}

/// `$CODEX_IO_LOG` switch, same semantics as `web/server/src/infra/io_log.rs`: record unless
/// the value is explicitly an off word.
pub fn enabled() -> bool {
    match std::env::var("CODEX_IO_LOG") {
        Err(_) => true,
        Ok(value) => {
            let trimmed = value.trim().to_ascii_lowercase();
            if trimmed.is_empty() {
                return true;
            }
            !matches!(
                trimmed.as_str(),
                "0" | "false" | "no" | "off" | "n" | "disable" | "disabled"
            )
        }
    }
}

/// Per-value cap for body/header detail lines (`CODEX_IO_LOG_BODY_MAX`, `0` = unlimited).
pub fn detail_max_chars() -> usize {
    match std::env::var("CODEX_IO_LOG_BODY_MAX") {
        Ok(value) => match value.trim().parse::<usize>() {
            Ok(0) => usize::MAX,
            Ok(parsed) => parsed,
            Err(_) => DEFAULT_DETAIL_MAX_CHARS,
        },
        Err(_) => DEFAULT_DETAIL_MAX_CHARS,
    }
}

/// Log file path: `<dir>/io-requests-YYYY-MM-DD.log`.
///
/// `$CODEX_LOG_DIR` wins (desktop install `log/`); otherwise the repo root `log/`, detected
/// the same way as the web-server so both processes agree on one file.
pub fn resolve_log_path() -> PathBuf {
    resolve_log_path_for(&local_date())
}

/// Same as [`resolve_log_path`] but with an explicit date suffix (test seam).
pub fn resolve_log_path_for(date: &str) -> PathBuf {
    let name = format!("io-requests-{date}.log");
    if let Ok(value) = std::env::var("CODEX_LOG_DIR") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join(name);
        }
    }
    if Path::new("web/ui/package.json").exists() {
        PathBuf::from("log").join(name)
    } else if Path::new("../ui/package.json").exists() {
        PathBuf::from("../../log").join(name)
    } else {
        PathBuf::from("log").join(name)
    }
}

/// Local date `YYYY-MM-DD` (local tz, matching the web-server split).
pub fn local_date() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// `YYYY-MM-DD HH:MM:SS.mmm` in local time — readable without a converter.
fn timestamp() -> String {
    Local::now().format("%Y-%m-%d %H:%M:%S%.3f").to_string()
}

/// `892ms` / `1.24s` / `2m 05s`, reusing the repo-wide duration wording.
fn format_duration_ms(ms: u128) -> String {
    if ms < 1000 {
        format!("{ms}ms")
    } else if ms < 60_000 {
        format!("{:.2}s", ms as f64 / 1000.0)
    } else {
        let minutes = ms / 60_000;
        let seconds = (ms % 60_000) / 1000;
        format!("{minutes}m {seconds:02}s")
    }
}

/// Appends a pre-rendered block to an explicit path (blocking). Test/inspection seam; the
/// normal entry point is [`emit`].
pub fn append_block_to(path: &Path, block: &str) {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        let _ = std::fs::create_dir_all(parent);
    }
    write_bom_if_new(path);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(payload(block).as_bytes());
    }
}

async fn append_block(block: &str) {
    let path = resolve_log_path();
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    // `create_new` decides who writes the BOM, so concurrent processes never double it.
    write_bom_if_new(&path);
    if let Ok(mut file) = tokio::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .await
    {
        use tokio::io::AsyncWriteExt;
        let _ = file.write_all(payload(block).as_bytes()).await;
    }
}

/// Synchronous fallback used when no tokio runtime is available.
fn append_block_blocking(block: &str) {
    let path = resolve_log_path();
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        let _ = std::fs::create_dir_all(parent);
    }
    write_bom_if_new(&path);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = file.write_all(payload(block).as_bytes());
    }
}

/// One payload per record: a single append keeps concurrent processes from interleaving
/// halves of two records (summary line and its detail block stay together).
fn payload(block: &str) -> String {
    let mut out = String::with_capacity(block.len() + 1);
    out.push_str(block);
    out.push('\n');
    out
}

/// Writes the UTF-8 BOM exactly once per file.
///
/// `create_new` is the atomic "I created this file" token: the winner writes the BOM, every
/// other process just appends. Returns true when this call created the file.
fn write_bom_if_new(path: &Path) -> bool {
    let Ok(mut file) = std::fs::OpenOptions::new()
        .create_new(true)
        .append(true)
        .open(path)
    else {
        return false;
    };
    let _ = file.write_all(b"\xef\xbb\xbf");
    true
}

/// Collapses CR/LF/tabs so one logical line never spans two physical lines.
pub fn one_line(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_was_space = false;
    for ch in text.chars() {
        let mapped = match ch {
            '\r' | '\n' | '\t' => ' ',
            other => other,
        };
        if mapped == ' ' {
            if last_was_space {
                continue;
            }
            last_was_space = true;
        } else {
            last_was_space = false;
        }
        out.push(mapped);
    }
    out.trim().to_string()
}

/// Like [`one_line`] but keeps `\n` (body blocks read better with their own line breaks) and
/// still collapses CR/tabs and runs of blank space per line.
pub fn one_line_keep_newlines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (index, line) in text.split('\n').enumerate() {
        if index > 0 {
            out.push('\n');
            out.push_str("    ");
        }
        out.push_str(&one_line(line));
    }
    out.trim_end().to_string()
}

/// Truncates on char boundaries (never splits a UTF-8 sequence) and marks the cut.
pub fn truncate_chars(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push_str(&format!("…[truncated {} chars]", count - max));
    out
}

/// Renders headers as `name=value` pairs, masking the sensitive set.
///
/// Takes plain pairs so this crate needs no `http` dependency; callers pass
/// `headers.iter().map(|(k, v)| (k.as_str(), v.to_str().unwrap_or("<binary>")))`.
pub fn redact_headers<'a, I>(headers: I) -> String
where
    I: IntoIterator<Item = (&'a str, &'a str)>,
{
    let mut pairs: Vec<String> = headers
        .into_iter()
        .map(|(name, value)| {
            let lowered = name.to_ascii_lowercase();
            if SENSITIVE_HEADERS.contains(&lowered.as_str()) {
                format!("{lowered}=***")
            } else {
                format!("{lowered}={}", truncate_chars(&one_line(value), 200))
            }
        })
        .collect();
    pairs.sort();
    pairs.join(" ")
}

/// Masks token/password-like keys in a JSON body (recursively) before logging it.
pub fn redact_json(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, value)| {
                    let lowered = key.to_ascii_lowercase();
                    if SENSITIVE_JSON_KEYS
                        .iter()
                        .any(|sensitive| lowered.contains(sensitive))
                    {
                        (key.clone(), Value::String("***".to_string()))
                    } else {
                        (key.clone(), redact_json(value))
                    }
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(redact_json).collect()),
        other => other.clone(),
    }
}

/// Serializes a JSON body for a detail line, redacted, one line of `n` chars max.
pub fn json_detail(value: &Value) -> String {
    match serde_json::to_string(&redact_json(value)) {
        Ok(text) => text,
        Err(err) => format!("<unserializable: {err}>"),
    }
}

#[cfg(test)]
mod tests {
    use super::IoLogRecord;
    use super::Phase;
    use super::Source;
    use super::format_duration_ms;
    use super::json_detail;
    use super::one_line;
    use super::one_line_keep_newlines;
    use super::redact_headers;
    use super::resolve_log_path_for;
    use super::truncate_chars;
    use serde_json::json;

    #[test]
    fn record_renders_aligned_single_line() {
        let line = IoLogRecord::new(
            Source::Model,
            Phase::Done,
            "POST",
            "https://test.example.com/assistant/v2/responses",
        )
        .status(200)
        .latency(892)
        .field("thread", "01a2075a")
        .field("turn", "01a207fb")
        .render();
        assert!(line.contains("| model | DONE POST "), "line={line}");
        assert!(line.contains("-> 200 |"), "line={line}");
        assert!(
            line.ends_with("| thread=01a2075a turn=01a207fb"),
            "line={line}"
        );
        // Local, human readable timestamp: `YYYY-MM-DD HH:MM:SS.mmm`.
        assert_eq!(&line[4..5], "-", "line={line}");
        assert_eq!(&line[10..11], " ", "line={line}");
        assert_eq!(&line[13..14], ":", "line={line}");
    }

    #[test]
    fn details_render_as_indented_block_after_summary() {
        let block = IoLogRecord::new(Source::Jy, Phase::Req, "POST", "/query_agent_chat")
            .detail("url", "https://example.com/query_agent_chat")
            .detail("body", "{\"query\":\"茅台\"}")
            .render();
        let lines: Vec<&str> = block.split('\n').collect();
        assert_eq!(lines.len(), 3, "block={block}");
        assert!(lines[1].starts_with("    url: https://"), "block={block}");
        assert!(lines[2].starts_with("    body: "), "block={block}");
        // Summary stays first and keeps the fixed columns.
        assert!(lines[0].contains("| jy    | REQ  POST "), "block={block}");
    }

    #[test]
    fn missing_status_and_latency_render_as_dash() {
        let line = IoLogRecord::new(Source::Jy, Phase::Req, "", "/query_agent_chat").render();
        assert!(
            line.contains("| jy    | REQ  /query_agent_chat"),
            "line={line}"
        );
        assert!(line.contains("->   - |"), "line={line}");
    }

    #[test]
    fn empty_field_values_are_skipped() {
        let line = IoLogRecord::new(Source::Web, Phase::Done, "GET", "/api/x")
            .field("error", "  ")
            .field("bytes", "12")
            .detail("body", "  ")
            .render();
        assert!(line.ends_with("| bytes=12"), "line={line}");
        assert!(!line.contains("body:"), "line={line}");
    }

    #[test]
    fn multiline_payload_collapses_to_one_line() {
        assert_eq!(one_line("a\nb\r\nc\td"), "a b c d");
        assert_eq!(one_line("  spaced   out  "), "spaced out");
    }

    #[test]
    fn body_detail_keeps_newlines_but_indents_continuations() {
        let rendered = one_line_keep_newlines("{\n  \"a\": 1\n}");
        // Continuation lines are re-indented so the detail block stays visually nested,
        // and per-line whitespace is collapsed.
        assert_eq!(rendered, "{\n    \"a\": 1\n    }");
    }

    #[test]
    fn truncation_respects_char_boundaries() {
        assert_eq!(truncate_chars("short", 10), "short");
        // Cut lands on a char boundary and the marker reports how much was dropped.
        let cut = truncate_chars("中文中文中文", 3);
        assert!(cut.starts_with("中文中"), "cut={cut}");
        assert!(cut.contains("truncated 3"), "cut={cut}");
        // Multi-byte chars never panic or split, whatever the cut point.
        let long = "文".repeat(200);
        let cut = truncate_chars(&long, 5);
        assert!(cut.starts_with("文文文文文"), "cut={cut}");
        assert!(cut.contains("truncated 195"), "cut={cut}");
    }

    #[test]
    fn duration_wording_matches_repo_convention() {
        assert_eq!(format_duration_ms(250), "250ms");
        assert_eq!(format_duration_ms(1240), "1.24s");
        assert_eq!(format_duration_ms(125_000), "2m 05s");
    }

    #[test]
    fn sensitive_headers_are_masked() {
        let rendered = redact_headers([
            ("Authorization", "Bearer abc"),
            ("content-type", "application/json"),
        ]);
        assert!(
            rendered.contains("authorization=***"),
            "rendered={rendered}"
        );
        assert!(!rendered.contains("Bearer"), "rendered={rendered}");
        assert!(
            rendered.contains("content-type=application/json"),
            "rendered={rendered}"
        );
    }

    #[test]
    fn sensitive_json_keys_are_masked_recursively() {
        let body = json!({
            "model": "m",
            "apiKey": "sk-123",
            "nested": {"access_token": "t", "keep": 1},
            "list": [{"client_secret": "s"}],
        });
        let rendered = json_detail(&body);
        assert!(!rendered.contains("sk-123"), "rendered={rendered}");
        assert!(
            rendered.contains("\"apiKey\":\"***\""),
            "rendered={rendered}"
        );
        assert!(rendered.contains("\"keep\":1"), "rendered={rendered}");
        assert!(rendered.contains("\"model\":\"m\""), "rendered={rendered}");
    }

    #[test]
    fn daily_log_name_is_dated() {
        let path = resolve_log_path_for("2026-11-23");
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        assert_eq!(name, "io-requests-2026-11-23.log");
    }

    #[test]
    fn emit_writes_summary_and_details_to_disk() {
        let dir = std::env::temp_dir().join(format!("io-log-e2e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("io-requests-2026-11-24.log");
        let record = IoLogRecord::new(Source::Model, Phase::Req, "POST", "https://example.com/responses")
            .field("thread", "t-1")
            .detail("url", "https://example.com/responses")
            .detail("headers", "authorization=*** content-type=application/json")
            .detail("body", "{\"model\":\"m\"}");
        super::append_block_to(&path, &record.render());

        let raw = std::fs::read(&path).expect("log written");
        // BOM once, then one record: summary + 3 detail lines.
        assert_eq!(&raw[..3], "\u{feff}".as_bytes(), "bom head");
        let text = String::from_utf8(raw[3..].to_vec()).expect("utf-8 body");
        let lines: Vec<&str> = text.trim_end_matches('\n').split('\n').collect();
        assert_eq!(lines.len(), 4, "text={text}");
        assert!(lines[0].contains("| model | REQ  POST "), "text={text}");
        assert!(lines[1].starts_with("    url: https://example.com/responses"), "text={text}");
        assert!(lines[2].starts_with("    headers: "), "text={text}");
        assert!(lines[3].starts_with("    body: "), "text={text}");
        // Second append must not add another BOM.
        super::append_block_to(&path, &record.render());
        let raw2 = std::fs::read(&path).expect("log appended");
        assert_eq!(raw2.iter().filter(|b| **b == 0xef).count(), 1, "single bom");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn utf8_bom_constant_is_three_bytes() {
        assert_eq!("\u{feff}".as_bytes(), b"\xef\xbb\xbf");
    }
}
