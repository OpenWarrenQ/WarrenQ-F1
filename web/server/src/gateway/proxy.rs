//! WebSocket 透传：浏览器 <-> 本服务 <-> 上游。
//!
//! `/rpc`（到 app-server）和 `/__vite_hmr`（到 Vite dev）共用同一个泵函数，区别只在目标 URL。
//!
//! 附带流式统计：`u2c`（上游 → 浏览器）方向嗅探 `turn/started` / `*/delta` /
//! `turn/completed`，按 turn 累计流式帧数，并在结束时打一行 `[stream-stats]`
//! 日志（总数 + 总时长 + 平均间隔）。嗅探只做 `serde_json` 只读解析，
//! 解析失败直接跳过，不影响透传。

use futures::{SinkExt, StreamExt};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::cron::approval::CronApprovalHub;

/// 把客户端 WS 与上游 WS 双向对泵。文本/二进制帧原样透传 JSON-RPC 线形协议。
pub async fn proxy_ws(
    client: axum::extract::ws::WebSocket,
    upstream_url: &str,
) -> Result<(), String> {
    proxy_ws_inner(client, upstream_url, None).await
}

pub async fn proxy_app_server_ws(
    client: axum::extract::ws::WebSocket,
    upstream_url: &str,
    approvals: Arc<CronApprovalHub>,
) -> Result<(), String> {
    proxy_ws_inner(client, upstream_url, Some(approvals)).await
}

async fn proxy_ws_inner(
    client: axum::extract::ws::WebSocket,
    upstream_url: &str,
    approvals: Option<Arc<CronApprovalHub>>,
) -> Result<(), String> {
    let (upstream, _) = tokio_tungstenite::connect_async(upstream_url)
        .await
        .map_err(|e| format!("dial upstream failed: {e}"))?;
    let (mut up_sink, mut up_stream) = upstream.split();
    let (mut cli_sink, mut cli_stream) = client.split();
    let forwarded = approvals
        .as_ref()
        .map(|_| Arc::new(Mutex::new(HashSet::new())));
    let client_requests = forwarded.clone();

    // client -> upstream。浏览器不能自行声明由独立 WS 调度器设置的定时轮次来源。
    let c2u = async move {
        while let Some(msg) = cli_stream.next().await {
            let msg = msg.map_err(|e| format!("client recv: {e}"))?;
            let out = match msg {
                axum::extract::ws::Message::Text(t) => {
                    let text = if let Some(ids) = &client_requests {
                        let Some(message) = prepare_client_message(t.as_str(), ids) else {
                            continue;
                        };
                        message.into_owned()
                    } else {
                        t.to_string()
                    };
                    tokio_tungstenite::tungstenite::Message::Text(text.into())
                }
                axum::extract::ws::Message::Binary(b) => {
                    tokio_tungstenite::tungstenite::Message::Binary(b)
                }
                axum::extract::ws::Message::Ping(b) => {
                    tokio_tungstenite::tungstenite::Message::Ping(b)
                }
                axum::extract::ws::Message::Pong(b) => {
                    tokio_tungstenite::tungstenite::Message::Pong(b)
                }
                axum::extract::ws::Message::Close(c) => {
                    let frame = c.map(|c| tokio_tungstenite::tungstenite::protocol::CloseFrame {
                        code: c.code.into(),
                        reason: c.reason.to_string().into(),
                    });
                    tokio_tungstenite::tungstenite::Message::Close(frame)
                }
            };
            up_sink
                .send(out)
                .await
                .map_err(|e| format!("upstream send: {e}"))?;
        }
        Ok::<(), String>(())
    };

    // upstream -> client（透传 + 流式嗅探统计）。
    let u2c = async move {
        let mut stats: HashMap<String, TurnStreamStats> = HashMap::new();
        while let Some(msg) = up_stream.next().await {
            let msg = msg.map_err(|e| format!("upstream recv: {e}"))?;
            let out = match msg {
                tokio_tungstenite::tungstenite::Message::Text(t) => {
                    if approvals
                        .as_ref()
                        .zip(forwarded.as_ref())
                        .is_some_and(|(hub, ids)| !allow_upstream_message(t.as_str(), hub, ids))
                    {
                        continue;
                    }
                    observe_upstream_text(t.as_str(), &mut stats);
                    axum::extract::ws::Message::Text(t.to_string().into())
                }
                tokio_tungstenite::tungstenite::Message::Binary(b) => {
                    axum::extract::ws::Message::Binary(b)
                }
                tokio_tungstenite::tungstenite::Message::Ping(b) => {
                    axum::extract::ws::Message::Ping(b)
                }
                tokio_tungstenite::tungstenite::Message::Pong(b) => {
                    axum::extract::ws::Message::Pong(b)
                }
                tokio_tungstenite::tungstenite::Message::Close(c) => {
                    let frame = c.map(|c| axum::extract::ws::CloseFrame {
                        code: c.code.into(),
                        reason: c.reason.to_string().into(),
                    });
                    axum::extract::ws::Message::Close(frame)
                }
                tokio_tungstenite::tungstenite::Message::Frame(_) => continue,
            };
            cli_sink
                .send(out)
                .await
                .map_err(|e| format!("client send: {e}"))?;
        }
        // 连接结束时，未正常 completed 的 turn 打部分统计，避免静默丢失。
        if !stats.is_empty() {
            let now = Instant::now();
            for s in stats.values() {
                s.log_partial(now);
            }
        }
        Ok::<(), String>(())
    };

    tokio::select! {
        r = c2u => r,
        r = u2c => r,
    }
}

fn allow_upstream_message(
    text: &str,
    hub: &CronApprovalHub,
    forwarded: &Mutex<HashSet<String>>,
) -> bool {
    let Ok(message) = serde_json::from_str::<Value>(text) else {
        return true;
    };
    let Some(method) = message.get("method").and_then(Value::as_str) else {
        return true;
    };
    if let Some(id) = request_key(message.get("id")) {
        if hub.owns_request(&message) {
            return false;
        }
        return forwarded.lock().is_ok_and(|mut ids| {
            ids.insert(id);
            true
        });
    }
    if method == "serverRequest/resolved" {
        if let (Some(id), Ok(mut ids)) = (
            request_key(message.pointer("/params/requestId")),
            forwarded.lock(),
        ) {
            ids.remove(&id);
        }
    }
    if method == "turn/completed" {
        if let (Some(thread_id), Some(turn_id)) = (
            message.pointer("/params/threadId").and_then(Value::as_str),
            message.pointer("/params/turn/id").and_then(Value::as_str),
        ) {
            hub.complete_turn(thread_id, turn_id);
        }
    }
    true
}

fn prepare_client_message<'a>(
    text: &'a str,
    forwarded: &Mutex<HashSet<String>>,
) -> Option<Cow<'a, str>> {
    let Ok(mut message) = serde_json::from_str::<Value>(text) else {
        return Some(Cow::Borrowed(text));
    };
    if message.get("result").is_some() || message.get("error").is_some() {
        // 响应只能匹配曾交付给此连接的请求，包括附带冗余 RPC 字段的响应。
        let id = request_key(message.get("id"))?;
        return forwarded
            .lock()
            .is_ok_and(|mut ids| ids.remove(&id))
            .then_some(Cow::Borrowed(text));
    }
    if message.get("method").and_then(Value::as_str) == Some("turn/start")
        && message
            .pointer("/params/turnTrigger")
            .and_then(Value::as_str)
            == Some("cron")
    {
        message
            .get_mut("params")?
            .as_object_mut()?
            .remove("turnTrigger");
        return Some(Cow::Owned(message.to_string()));
    }
    Some(Cow::Borrowed(text))
}

fn request_key(value: Option<&Value>) -> Option<String> {
    value
        .filter(|id| id.is_string() || id.as_i64().is_some() || id.as_u64().is_some())
        .map(Value::to_string)
}

/// turn 键：`{thread_id}:{turn_id}`，同一连接上多线程多 turn 并发时互不串扰。
fn turn_key(thread_id: &str, turn_id: &str) -> String {
    format!("{thread_id}:{turn_id}")
}

/// 兼容 camelCase/snake_case 的字符串字段读取（与前端 `field(o, camel, snake)` 同口径）。
fn str_field(v: &Value, camel: &str, snake: &str) -> Option<String> {
    v.get(camel)
        .or_else(|| v.get(snake))
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// 是否流式帧：与前端 `isDeltaMethod` 同口径
/// （`item/agentMessage/delta` 或以 `/delta` / `Delta` 结尾）。
fn is_delta_method(method: &str) -> bool {
    method == "item/agentMessage/delta" || method.ends_with("/delta") || method.ends_with("Delta")
}

/// 从通知 params 里提取 (thread_id, turn_id)。
/// `turn/started` / `turn/completed` 的 turn id 藏在 `params.turn.id` 里，
/// 其余通知（delta 等）直接读 `params.turnId`。
fn extract_ids(method: &str, params: &Value) -> (Option<String>, Option<String>) {
    let thread_id = str_field(params, "threadId", "thread_id");
    if method == "turn/started" || method == "turn/completed" {
        if let Some(id) = params
            .get("turn")
            .and_then(|t| t.get("id"))
            .and_then(Value::as_str)
        {
            return (thread_id, Some(id.to_string()));
        }
        // 兜底：部分实现可能直接带 turnId。
        let turn_id = str_field(params, "turnId", "turn_id");
        return (thread_id, turn_id);
    }
    let turn_id = str_field(params, "turnId", "turn_id");
    (thread_id, turn_id)
}

/// 一轮 turn 的流式统计。
struct TurnStreamStats {
    thread_id: String,
    turn_id: String,
    started_at: Instant,
    first_delta_at: Option<Instant>,
    last_delta_at: Option<Instant>,
    count: u64,
    gap_sum_ms: f64,
    max_gap_ms: f64,
    per_method: HashMap<String, u64>,
}

impl TurnStreamStats {
    fn new(thread_id: String, turn_id: String, now: Instant) -> Self {
        Self {
            thread_id,
            turn_id,
            started_at: now,
            first_delta_at: None,
            last_delta_at: None,
            count: 0,
            gap_sum_ms: 0.0,
            max_gap_ms: 0.0,
            per_method: HashMap::new(),
        }
    }

    fn record_delta(&mut self, method: &str, now: Instant) {
        self.count += 1;
        *self.per_method.entry(method.to_string()).or_insert(0) += 1;
        if let Some(last) = self.last_delta_at {
            let gap_ms = now.duration_since(last).as_secs_f64() * 1000.0;
            self.gap_sum_ms += gap_ms;
            if gap_ms > self.max_gap_ms {
                self.max_gap_ms = gap_ms;
            }
        } else {
            self.first_delta_at = Some(now);
        }
        self.last_delta_at = Some(now);
    }

    /// 平均间隔 = 相邻 delta 间隙之和 / (count - 1)，count < 2 时为 0。
    fn avg_gap_ms(&self) -> f64 {
        if self.count >= 2 {
            self.gap_sum_ms / (self.count - 1) as f64
        } else {
            0.0
        }
    }

    fn total_ms(&self, now: Instant) -> f64 {
        now.duration_since(self.started_at).as_secs_f64() * 1000.0
    }

    fn first_delta_ms(&self) -> f64 {
        self.first_delta_at
            .map(|t| t.duration_since(self.started_at).as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }

    fn kinds_str(&self) -> String {
        let mut kinds: Vec<(String, u64)> = self
            .per_method
            .iter()
            .map(|(k, v)| (k.clone(), *v))
            .collect();
        kinds.sort_by_key(|b| std::cmp::Reverse(b.1));
        kinds
            .iter()
            .take(4)
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join(",")
    }

    /// turn 正常结束：总数 + 总时长 + 平均间隔，一行 info。
    fn log_finished(&self, now: Instant) {
        tracing::info!(
            "[stream-stats] turn finished thread={} turn={} stream_count={} total_ms={:.0} avg_gap_ms={:.1} first_delta_ms={:.0} max_gap_ms={:.1} kinds=[{}]",
            self.thread_id,
            self.turn_id,
            self.count,
            self.total_ms(now),
            self.avg_gap_ms(),
            self.first_delta_ms(),
            self.max_gap_ms,
            self.kinds_str(),
        );
    }

    /// 连接断开时未完成 turn 的部分统计（warn，避免与正常完成混淆）。
    fn log_partial(&self, now: Instant) {
        tracing::warn!(
            "[stream-stats] turn partial(drop) thread={} turn={} stream_count={} total_ms={:.0} avg_gap_ms={:.1} kinds=[{}]",
            self.thread_id,
            self.turn_id,
            self.count,
            self.total_ms(now),
            self.avg_gap_ms(),
            self.kinds_str(),
        );
    }
}

/// 嗅探上游文本帧：只处理 `turn/started` / `*/delta` / `turn/completed`，
/// 其余（响应帧、Vite HMR、其它通知）直接返回。永不抛错。
fn observe_upstream_text(text: &str, stats: &mut HashMap<String, TurnStreamStats>) {
    let v: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return,
    };
    let method = match v.get("method").and_then(Value::as_str) {
        Some(m) => m,
        None => return, // `{id, result|error}` 响应帧，无 method。
    };
    let is_start = method == "turn/started";
    let is_end = method == "turn/completed";
    let is_delta = is_delta_method(method);
    if !is_start && !is_end && !is_delta {
        return;
    }
    let params = match v.get("params") {
        Some(p) => p,
        None => return,
    };
    let (thread_opt, turn_opt) = extract_ids(method, params);
    let thread_id = match thread_opt {
        Some(t) => t,
        None => return,
    };
    let turn_id = match turn_opt {
        Some(t) => t,
        None => {
            // turnId 缺失兜底：该 thread 下恰好只有一轮在跑时归因到它。
            let mut sole_key: Option<String> = None;
            let mut sole_turn: Option<(String, String)> = None;
            for s in stats.values() {
                if s.thread_id == thread_id {
                    if sole_key.is_some() {
                        sole_key = None;
                        sole_turn = None;
                        break;
                    }
                    sole_key = Some(turn_key(&s.thread_id, &s.turn_id));
                    sole_turn = Some((s.thread_id.clone(), s.turn_id.clone()));
                }
            }
            match (sole_key, sole_turn) {
                (Some(_), Some((_, turn))) => turn,
                _ => return,
            }
        }
    };

    let now = Instant::now();
    if is_start {
        tracing::debug!(
            "[stream-stats] turn started thread={} turn={}",
            thread_id,
            turn_id,
        );
        stats.insert(
            turn_key(&thread_id, &turn_id),
            TurnStreamStats::new(thread_id, turn_id, now),
        );
    } else if is_delta {
        let key = turn_key(&thread_id, &turn_id);
        // 迟到/乱序（没见过 started，如中途建连）：以首个 delta 为起点懒创建。
        let entry = stats
            .entry(key)
            .or_insert_with(|| TurnStreamStats::new(thread_id.clone(), turn_id.clone(), now));
        entry.record_delta(method, now);
    } else if is_end {
        let key = turn_key(&thread_id, &turn_id);
        if let Some(s) = stats.remove(&key) {
            s.log_finished(now);
        } else {
            tracing::debug!(
                "[stream-stats] turn completed without tracked deltas thread={} turn={}",
                thread_id,
                turn_id,
            );
        }
    }
}

/// 把 Vite HTTP 基址换成 WS 基址并拼上 `path_and_query`。
/// 如 `http://127.0.0.1:5173` + `/__vite_hmr` -> `ws://127.0.0.1:5173/__vite_hmr`。
pub fn vite_ws_url(http_base: &str, path_and_query: &str) -> String {
    let base = http_base.trim_end_matches('/');
    let ws_base = if let Some(rest) = base.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = base.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        base.to_string()
    };
    format!("{ws_base}{path_and_query}")
}

#[cfg(test)]
mod tests {
    use super::{
        allow_upstream_message, is_delta_method, observe_upstream_text, prepare_client_message,
        CronApprovalHub, TurnStreamStats,
    };
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;
    use std::time::Duration;

    #[test]
    fn cron_approvals_have_a_single_response_path() {
        let hub = CronApprovalHub::default();
        let forwarded = Mutex::new(HashSet::new());
        let run = hub.register_turn("shared-thread");
        let cron_request = r#"{"id":1,"method":"item/permissions/requestApproval","params":{"threadId":"shared-thread","turnId":"cron-turn"}}"#;
        assert!(!allow_upstream_message(cron_request, &hub, &forwarded));
        assert!(prepare_client_message(r#"{"id":1,"result":{}}"#, &forwarded).is_none());
        assert!(
            prepare_client_message(r#"{"id":1,"method":null,"result":{}}"#, &forwarded).is_none()
        );
        run.set_turn_id("cron-turn");
        assert!(!allow_upstream_message(cron_request, &hub, &forwarded));

        let chat_request = r#"{"id":2,"method":"item/permissions/requestApproval","params":{"threadId":"shared-thread","turnId":"chat-turn"}}"#;
        assert!(allow_upstream_message(chat_request, &hub, &forwarded));
        assert!(prepare_client_message(r#"{"id":2,"result":{}}"#, &forwarded).is_some());
        assert!(prepare_client_message(r#"{"id":2,"result":{}}"#, &forwarded).is_none());
        assert!(prepare_client_message(
            r#"{"id":1,"method":"thread/list","params":{}}"#,
            &forwarded
        )
        .is_some());
        drop(run);
        assert!(!allow_upstream_message(cron_request, &hub, &forwarded));
        assert!(allow_upstream_message(
            r#"{"method":"turn/completed","params":{"threadId":"shared-thread","turn":{"id":"cron-turn"}}}"#,
            &hub,
            &forwarded
        ));
        assert!(!hub.owns_request(&serde_json::from_str(cron_request).unwrap_or_default()));
    }

    #[test]
    fn browser_turn_start_cannot_claim_the_reserved_cron_trigger() {
        let forwarded = Mutex::new(HashSet::new());
        let message = r#"{"id":17,"method":"turn/start","params":{"threadId":"thread","turnTrigger":"cron","input":[{"type":"text","text":"hello"}]}}"#;
        let forwarded_message = prepare_client_message(message, &forwarded)
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
        assert_eq!(
            forwarded_message,
            Some(serde_json::json!({
                "id": 17, "method": "turn/start", "params": {
                    "threadId": "thread", "input": [{"type": "text", "text": "hello"}]
                }
            }))
        );
        let normal =
            r#"{"id":42,"method":"turn/start","params":{"turnTrigger":"other","input":[]}}"#;
        assert_eq!(
            prepare_client_message(normal, &forwarded).as_deref(),
            Some(normal)
        );
    }

    #[test]
    fn delta_method_matches_frontend_rule() {
        assert!(is_delta_method("item/agentMessage/delta"));
        assert!(is_delta_method("item/reasoning/summaryText/delta"));
        assert!(is_delta_method("item/commandExecution/outputDelta"));
        assert!(!is_delta_method("turn/completed"));
        assert!(!is_delta_method("item/completed"));
        assert!(!is_delta_method("turn/started"));
    }

    #[test]
    fn turn_stream_stats_avg_gap_math() {
        let t0 = std::time::Instant::now();
        let mut s = TurnStreamStats::new("th1".to_string(), "tu1".to_string(), t0);
        s.record_delta("item/agentMessage/delta", t0 + Duration::from_millis(100));
        s.record_delta("item/agentMessage/delta", t0 + Duration::from_millis(300));
        s.record_delta(
            "item/reasoning/summaryText/delta",
            t0 + Duration::from_millis(600),
        );
        assert_eq!(s.count, 3);
        // 间隙 200ms + 300ms = 500ms，均值 250ms（允许调度抖动 ±20ms）。
        let avg = s.avg_gap_ms();
        assert!(
            (240.0..=260.0).contains(&avg),
            "avg_gap_ms={avg} out of range"
        );
        let first = s.first_delta_ms();
        assert!(
            (80.0..=120.0).contains(&first),
            "first_delta_ms={first} out of range"
        );
    }

    #[test]
    fn observe_full_turn_lifecycle_clears_state() {
        let mut stats: HashMap<String, TurnStreamStats> = HashMap::new();
        observe_upstream_text(
            r#"{"method":"turn/started","params":{"threadId":"th1","turn":{"id":"tu1"}}}"#,
            &mut stats,
        );
        assert_eq!(stats.len(), 1);
        observe_upstream_text(
            r#"{"method":"item/agentMessage/delta","params":{"threadId":"th1","turnId":"tu1","itemId":"it1","delta":"hi"}}"#,
            &mut stats,
        );
        observe_upstream_text(
            r#"{"method":"item/reasoning/summaryText/delta","params":{"threadId":"th1","turnId":"tu1","itemId":"it2","delta":"think"}}"#,
            &mut stats,
        );
        // snake_case 同样识别（与前端 field(o, camel, snake) 同口径）。
        observe_upstream_text(
            r#"{"method":"turn/started","params":{"thread_id":"th2","turn":{"id":"tu2"}}}"#,
            &mut stats,
        );
        assert_eq!(stats.len(), 2);
        observe_upstream_text(
            r#"{"method":"turn/completed","params":{"threadId":"th1","turn":{"id":"tu1","status":"completed"}}}"#,
            &mut stats,
        );
        assert_eq!(stats.len(), 1);
        // 非 turn 帧不影响统计。
        observe_upstream_text(r#"{"id":1,"result":{"ok":true}}"#, &mut stats);
        assert_eq!(stats.len(), 1);
    }
}
