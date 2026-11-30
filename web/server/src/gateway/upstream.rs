//! 上游 app-server WS 小客户端（`cron/executor.rs`、`channels/mod.rs` 同语义的公用版）。
//!
//! 只服务需要"自己起一条连接跑一段 RPC"的场景（标题生成等），不参与浏览器 `/rpc` 透传
//! （那是 `gateway/proxy.rs` 的对泵）。语义与既有两个私有实现保持一致：
//! - 握手固定 `initialize` → `initialized`，`clientInfo.name` 由调用方区分来源；
//! - `request` 只认自己的 `{id, result|error}`，期间收到的通知/反向请求按需处理；
//! - 反向审批请求（`{id, method}`）默认回 JSON-RPC error：非交互场景不能猜 `decision` 形状。
//!
//! 与 cron/channels 的差异：本模块 `notify` 与超时可配，且额外提供 `wait_for_turn`
//! 返回整轮 `turn`（可直接抽 `agentMessage`），避免调用方各自重复解析。

use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::time::Duration;

/// 单条 RPC 的默认超时（与 cron executor 一致）。
pub const RPC_TIMEOUT_SECS: u64 = 30;

type WsSink = futures::stream::SplitSink<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    tokio_tungstenite::tungstenite::Message,
>;
type WsStream = futures::stream::SplitStream<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
>;

/// 一条已完成握手的上游连接。
pub struct UpstreamConn {
    next_id: u64,
    sink: WsSink,
    stream: WsStream,
}

impl UpstreamConn {
    /// 建连并完成握手。
    ///
    /// `client_info_name` 只影响上游日志/analytics 归类（如 `xiaoq-web-title`）；
    /// `experimental_api` 决定能否使用 `#[experimental]` 标注的请求字段
    ///（app-server 在 `message_processor.rs` 按字段逐个拦截）。
    pub async fn connect(
        url: &str,
        client_info_name: &str,
        experimental_api: bool,
    ) -> Result<Self, String> {
        let (ws, _) = tokio_tungstenite::connect_async(url)
            .await
            .map_err(|e| format!("dial upstream {url} failed: {e}"))?;
        let (sink, stream) = ws.split();
        let mut conn = Self {
            next_id: 1,
            sink,
            stream,
        };
        let mut init = json!({
            "clientInfo": { "name": client_info_name, "version": "0.1.0" },
        });
        if experimental_api {
            init["capabilities"] = json!({ "experimentalApi": true });
        }
        conn.request("initialize", init).await?;
        conn.notify("initialized", Value::Null).await?;
        Ok(conn)
    }

    async fn send(&mut self, v: Value) -> Result<(), String> {
        let text = serde_json::to_string(&v).map_err(|e| format!("encode rpc: {e}"))?;
        self.sink
            .send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
            .await
            .map_err(|e| format!("upstream send: {e}"))
    }

    /// 发通知（无 `id`，不等响应）。
    pub async fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        self.send(json!({ "method": method, "params": params }))
            .await
    }

    /// 发请求并等本 id 的 `{id, result|error}`。
    ///
    /// 期间收到的通知一律丢弃（调用方若需等待特定通知，用 [`Self::wait_for_turn`]）；
    /// 反向审批请求直接回 error（非交互）。
    pub async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({ "id": id, "method": method, "params": params }))
            .await?;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(RPC_TIMEOUT_SECS);
        loop {
            let msg = tokio::time::timeout_at(deadline, self.stream.next())
                .await
                .map_err(|_| format!("rpc timeout: {method}"))?;
            let Some(msg) = msg else {
                return Err(format!("upstream closed during {method}"));
            };
            let msg = msg.map_err(|e| format!("upstream recv: {e}"))?;
            let text = match msg {
                tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                tokio_tungstenite::tungstenite::Message::Close(_) => {
                    return Err(format!("upstream closed during {method}"));
                }
                _ => continue,
            };
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            if is_server_request(&v) {
                self.deny_server_request(&v).await;
                continue;
            }
            if v.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(err) = v.get("error") {
                return Err(format!("rpc {method} error: {err}"));
            }
            return Ok(v.get("result").cloned().unwrap_or(Value::Null));
        }
    }

    /// 等 `turn/completed`，返回该轮的 `turn` 全量（含 `items`）。
    ///
    /// `turn_id` 传空串表示接受该 thread 的任意 turn 完成（启动早期通知尚未带 turn id 时用）。
    pub async fn wait_for_turn(
        &mut self,
        thread_id: &str,
        turn_id: &str,
        timeout: Duration,
    ) -> Result<Value, String> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let msg = tokio::time::timeout_at(deadline, self.stream.next())
                .await
                .map_err(|_| "wait turn/completed timed out".to_string())?;
            let Some(msg) = msg else {
                return Err("upstream closed while waiting turn".to_string());
            };
            let msg = msg.map_err(|e| format!("upstream recv: {e}"))?;
            let text = match msg {
                tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                tokio_tungstenite::tungstenite::Message::Close(_) => {
                    return Err("upstream closed while waiting turn".to_string());
                }
                _ => continue,
            };
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            if is_server_request(&v) {
                self.deny_server_request(&v).await;
                continue;
            }
            if v.get("method").and_then(Value::as_str) != Some("turn/completed") {
                continue;
            }
            let params = v.get("params").cloned().unwrap_or(Value::Null);
            let got_thread = params
                .get("threadId")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if got_thread != thread_id {
                continue;
            }
            let turn = params.get("turn").cloned().unwrap_or(Value::Null);
            let got_turn = turn.get("id").and_then(Value::as_str).unwrap_or_default();
            if turn_id.is_empty() || got_turn == turn_id {
                return Ok(turn);
            }
        }
    }

    async fn deny_server_request(&mut self, v: &Value) {
        let rid = v.get("id").cloned().unwrap_or(Value::Null);
        let _ = self
            .send(json!({
                "id": rid,
                "error": { "code": -32000, "message": "non-interactive: approval denied" }
            }))
            .await;
    }

    /// 尽力关闭连接（失败不报错，调用方已在收尾路径上）。
    pub async fn close(mut self) {
        let _ = self
            .sink
            .send(tokio_tungstenite::tungstenite::Message::Close(None))
            .await;
    }
}

/// 上游反向请求（同时带 `id` 与 `method`）：审批/用户输入等，非交互场景一律拒绝。
pub fn is_server_request(v: &Value) -> bool {
    v.get("id").is_some() && v.get("method").is_some()
}

/// 从 `turn.items[]` 里抽最后一条 `agentMessage.text`（结构化输出的载体）。
pub fn extract_agent_text(turn: &Value) -> Option<String> {
    let items = turn.get("items").and_then(Value::as_array)?;
    let mut out = None;
    for item in items {
        if item.get("type").and_then(Value::as_str) == Some("agentMessage") {
            if let Some(text) = item.get("text").and_then(Value::as_str) {
                out = Some(text.to_string());
            }
        }
    }
    out
}
