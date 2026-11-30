//! channels 域装配：`ChannelManager::new + spawn + status_snapshot`。
//!
//! 源语义平替：`allow-from/allowlists/command-gating/typing/run-state-machine`。
//! 并发：单 `chat` 串行（第二条排队），多 `chat` 并行。

pub mod approval;
pub mod binding_store;
pub mod feishu;
pub mod feishu_accounts;
pub mod mock;
pub mod types;
pub mod wecom;
pub mod wecom_accounts;
pub mod weixin;
pub mod weixin_accounts;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::{SinkExt, StreamExt};

pub use approval::{ApprovalHub, ApprovalReply, APPROVAL_WAIT_SECS};
pub use binding_store::BindingStore;
pub use feishu::FeishuService;
pub use feishu_accounts::FeishuAccountPublic;
pub use types::{Binding, ChannelKind, ChannelStatus, IMMessage};
pub use wecom::WecomService;
pub use wecom_accounts::WecomAccountPublic;
pub use weixin::WeixinService;
pub use weixin_accounts::WeixinAccountPublic;

const RPC_TIMEOUT_SECS: u64 = 30;
const TURN_WAIT_SECS: u64 = 600;

enum CronDestination {
    Feishu {
        account: String,
        chat: String,
    },
    Wecom {
        account: String,
        chat: String,
    },
    Weixin {
        base: String,
        token: String,
        user: String,
        context_token: Option<String>,
    },
}

#[derive(Default)]
pub struct CronSendResult {
    pub sent: usize,
    pub errors: Vec<String>,
}

impl CronSendResult {
    fn record(&mut self, part: &str, result: Result<(), String>) {
        match result {
            Ok(()) => self.sent += 1,
            Err(error) => self.errors.push(format!("{part} {error}")),
        }
    }
}

/// 渠道管理器（`AppState.channels` 唯一持有者）。
#[derive(Clone)]
pub struct ChannelManager {
    store: Arc<BindingStore>,
    upstream_ws: String,
    #[allow(dead_code)]
    http_client: reqwest::Client,
    seen: Arc<tokio::sync::RwLock<HashSet<String>>>,
    locks: Arc<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>>,
    weixin: Arc<WeixinService>,
    feishu: Arc<FeishuService>,
    wecom: Arc<WecomService>,
    approvals: Arc<ApprovalHub>,
    /// `true` = 渠道内 IM 文本人工授权（`Y/N/YS/NS`）；`false` = 旧语义一律拒绝。
    /// 由 `CODEX_CHANNELS_APPROVAL=prompt|1|true` 显式开启，默认 `deny` 保现状。
    approval_prompt: bool,
    /// `{CODEX_HOME}`：headless 建 thread 时解析默认 `modelProvider` 用（见 `infra::model_provider`）。
    codex_home: PathBuf,
}

impl ChannelManager {
    pub fn new(
        channels_file: PathBuf,
        upstream_ws: String,
        http_client: reqwest::Client,
        codex_home: PathBuf,
    ) -> Self {
        let weixin = Arc::new(WeixinService::new(
            channels_file.clone(),
            http_client.clone(),
        ));
        let feishu = Arc::new(FeishuService::new(
            channels_file.clone(),
            http_client.clone(),
        ));
        let wecom = Arc::new(WecomService::new(channels_file.clone()));
        // 默认读 env；`main.rs` 会用 `ServerConfig.channels_approval` 覆盖（单一来源仍是 env/CLI）。
        let approval_prompt = approval::approval_prompt_from_env();
        Self {
            store: Arc::new(BindingStore::new(channels_file)),
            upstream_ws,
            http_client,
            seen: Arc::new(tokio::sync::RwLock::new(HashSet::new())),
            locks: Arc::new(Mutex::new(HashMap::new())),
            weixin,
            feishu,
            wecom,
            approvals: Arc::new(ApprovalHub::new()),
            approval_prompt,
            codex_home,
        }
    }

    pub fn with_approval_prompt(mut self, v: bool) -> Self {
        self.approval_prompt = v;
        self
    }

    /// 常驻任务：微信 `getUpdates` + 飞书 WS + 企微 WS（各账号删除即停）。
    pub fn spawn(&self) {
        let this = self.clone();
        tokio::spawn(async move {
            let w = this.weixin.list_public().await;
            let f = this.feishu.list_public().await;
            let c = this.wecom.list_public().await;
            tracing::info!(
                "channels manager spawned (weixin={} feishu={} wecom={})",
                w.len(),
                f.len(),
                c.len()
            );
            for a in w {
                this.spawn_weixin_account(a.account_id);
            }
            for a in f {
                this.spawn_feishu_account(a.account_id);
            }
            for a in c {
                this.spawn_wecom_account(a.account_id);
            }
        });
    }

    /// 为单个微信账号起常驻轮询（扫码确认后调用；账号删除后轮询自停）。
    pub fn spawn_weixin_account(&self, account_id: String) {
        let this = self.clone();
        tokio::spawn(async move {
            this.weixin_monitor_loop(account_id).await;
        });
    }

    /// 微信 `getUpdates` 常驻：收消息 → 存 `context_token` → 复用 `handle_inbound` 跑 turn → `sendmessage` 真发。
    async fn weixin_monitor_loop(&self, account_id: String) {
        let Some(acc) = self.weixin.get_internal(&account_id).await else {
            return;
        };
        let base_url = acc
            .base_url
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| weixin::DEFAULT_BASE_URL.to_string());
        let token = acc.token.clone();
        if token.as_deref().map(str::trim).unwrap_or("").is_empty() {
            tracing::warn!("weixin monitor {account_id}: no token, standby");
            return;
        }
        self.weixin
            .announce_start(&base_url, token.as_deref())
            .await;
        tracing::info!("weixin monitor started account={account_id}");
        let mut buf = self.weixin.load_sync_buf(&account_id).await;
        let mut failures: u32 = 0;
        let mut seen_local: std::collections::VecDeque<String> = std::collections::VecDeque::new();
        loop {
            // 账号被删即停（无需 abort 句柄）。
            if self.weixin.get_internal(&account_id).await.is_none() {
                tracing::info!("weixin monitor stopped (account removed) account={account_id}");
                break;
            }
            let resp = match self
                .weixin
                .poll_updates(&base_url, token.as_deref(), &buf)
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    failures += 1;
                    tracing::warn!("weixin getUpdates failed account={account_id}: {e}");
                    tokio::time::sleep(std::time::Duration::from_secs(if failures >= 3 {
                        30
                    } else {
                        2
                    }))
                    .await;
                    continue;
                }
            };
            if WeixinService::session_expired(resp.ret, resp.errcode) {
                tracing::warn!(
                    "weixin session expired account={account_id}, monitor standby (re-login required)"
                );
                break;
            }
            let api_error = resp.ret.map(|r| r != 0).unwrap_or(false)
                || resp.errcode.map(|c| c != 0).unwrap_or(false);
            if api_error {
                failures += 1;
                tracing::warn!(
                    "weixin getUpdates api error account={account_id} ret={:?} errcode={:?} errmsg={:?}",
                    resp.ret,
                    resp.errcode,
                    resp.errmsg
                );
                tokio::time::sleep(std::time::Duration::from_secs(if failures >= 3 {
                    30
                } else {
                    2
                }))
                .await;
                continue;
            }
            failures = 0;
            if let Some(b) = resp.get_updates_buf {
                buf = b.clone();
                self.weixin.save_sync_buf(&account_id, &buf).await;
            }
            let msgs = resp.msgs.unwrap_or_default();
            for m in msgs {
                let (mid, from, ctx, text) = WeixinService::extract_wire(&m);
                if from.trim().is_empty() {
                    continue;
                }
                let dedup = format!("weixin:{mid}");
                if seen_local.contains(&dedup) {
                    continue;
                }
                seen_local.push_back(dedup);
                while seen_local.len() > 500 {
                    seen_local.pop_front();
                }
                if let Some(c) = ctx {
                    self.weixin.set_context_token(&account_id, &from, &c).await;
                }
                if text.trim().is_empty() {
                    continue;
                }
                let im = IMMessage {
                    platform: "weixin".to_string(),
                    message_id: mid,
                    chat_id: from.clone(),
                    user_id: from.clone(),
                    user_name: None,
                    text,
                };
                match self
                    .handle_inbound_with_account(im, Some(account_id.clone()))
                    .await
                {
                    Ok(reply) => {
                        let ctok = self.weixin.get_context_token(&account_id, &from).await;
                        if let Err(e) = self
                            .weixin
                            .send_texts(&base_url, token.as_deref(), &from, ctok.as_deref(), &reply)
                            .await
                        {
                            tracing::warn!("weixin send failed to={from}: {e}");
                        }
                    }
                    Err(e) if e.starts_with("duplicate:") => {}
                    Err(e) => {
                        let ctok = self.weixin.get_context_token(&account_id, &from).await;
                        let _ = self
                            .weixin
                            .send_texts(
                                &base_url,
                                token.as_deref(),
                                &from,
                                ctok.as_deref(),
                                &format!("处理失败：{e}"),
                            )
                            .await;
                    }
                }
            }
        }
    }

    // ── 微信扫码/账号（handlers 薄透传） ──

    pub async fn weixin_start_qr(&self) -> Result<(String, String), String> {
        self.weixin.start_qr().await
    }

    pub async fn weixin_poll_qr(&self, session_key: &str) -> serde_json::Value {
        let v = self.weixin.poll_qr_once(session_key).await;
        // 确认成功后立即起轮询（幂等：重复起同一账号只会多一条 standby 轮询，删除即停）。
        if v.get("status").and_then(|s| s.as_str()) == Some("confirmed") {
            if let Some(id) = v.get("accountId").and_then(|x| x.as_str()) {
                self.spawn_weixin_account(id.to_string());
            }
        }
        v
    }

    pub async fn weixin_submit_verify(&self, session_key: &str, code: &str) -> Result<(), String> {
        self.weixin.submit_verify(session_key, code).await
    }

    pub async fn list_weixin_accounts(&self) -> Vec<WeixinAccountPublic> {
        self.weixin.list_public().await
    }

    pub async fn delete_weixin_account(&self, account_id: &str) -> bool {
        self.weixin.remove_account(account_id).await
    }

    // ── 飞书账号（handlers 薄透传，注册成功即起 WS 常驻） ──

    pub async fn register_feishu(
        &self,
        app_id: &str,
        app_secret: &str,
    ) -> Result<FeishuAccountPublic, String> {
        let acc = self.feishu.register(app_id, app_secret).await?;
        self.spawn_feishu_account(acc.account_id.clone());
        Ok(acc)
    }

    pub async fn list_feishu_accounts(&self) -> Vec<FeishuAccountPublic> {
        self.feishu.list_public().await
    }

    pub async fn delete_feishu_account(&self, account_id: &str) -> bool {
        self.feishu.remove_account(account_id).await
    }

    /// 为单个飞书账号起 WS 常驻（`feishu-ws` 长连接，账号删除即停）。
    pub fn spawn_feishu_account(&self, account_id: String) {
        let this = self.clone();
        tokio::spawn(async move {
            this.feishu_monitor_loop(account_id).await;
        });
    }

    /// 飞书 WS 常驻：收 `im.message.receive_v1` → 复用 `handle_inbound` 跑 turn → REST 真发。
    async fn feishu_monitor_loop(&self, account_id: String) {
        use feishu_ws::{Client, Config, Event, Handler, State};
        struct Bridge {
            tx: tokio::sync::mpsc::UnboundedSender<serde_json::Value>,
        }
        impl Handler for Bridge {
            fn on_event(&self, event: Event) {
                // 3s 内必须返回（库代 ACK），只做投递，跑 turn 在后台任务做。
                let _ = self.tx.send(event.payload.clone());
            }
            fn on_state(&self, _state: State) {}
        }
        loop {
            // 账号被删即停。
            let Some(acc) = self.feishu.get_internal(&account_id).await else {
                tracing::info!("feishu monitor stopped (account removed) account={account_id}");
                break;
            };
            let secret = acc.app_secret.clone().unwrap_or_default();
            if acc.app_id.trim().is_empty() || secret.trim().is_empty() {
                tracing::warn!("feishu monitor {account_id}: no credentials, standby");
                return;
            }
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<serde_json::Value>();
            let bridge = Bridge { tx };
            let client = match Client::new(Config::new(acc.app_id.clone(), secret.clone())) {
                Ok(c) => c,
                Err(e) => {
                    tracing::warn!("feishu monitor {account_id} client build failed: {e}");
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    continue;
                }
            };
            tracing::info!("feishu monitor started account={account_id}");
            // `run` 负责重连；用 `stop` 通道让账号删除时能退出（轮询检查 + 关闭客户端无显式 abort，
            // 这里用 `tokio::select!` 包一层：删除即 break，外层 loop 顶部会退出）。
            let run_fut = client.run(&bridge, async {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    if self.feishu.get_internal(&account_id).await.is_none() {
                        break;
                    }
                }
            });
            futures::pin_mut!(run_fut);
            loop {
                tokio::select! {
                    res = &mut run_fut => {
                        match res {
                            Ok(()) => {
                                tracing::info!("feishu monitor exited account={account_id}");
                                break;
                            }
                            Err(e) => {
                                tracing::warn!("feishu monitor {account_id} stopped: {e}");
                                // 凭据被拒（长连接拒绝）直接 standby，等用户重新注册；否则 30s 后重建。
                                let msg = format!("{e}");
                                if msg.contains("auth") || msg.contains("401") || msg.contains("403") {
                                    return;
                                }
                                break;
                            }
                        }
                    }
                    Some(payload) = rx.recv() => {
                        // 只处理消息事件，其余（卡片回掉等）暂跳过。
                        let evt_type = payload.get("header")
                            .and_then(|h| h.get("event_type"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if evt_type != "im.message.receive_v1" {
                            continue;
                        }
                        // 复用 webhook 解析（WS payload 与回调同形）。
                        let msg = match feishu::parse_feishu_webhook(&payload) {
                            Ok(feishu::FeishuParse::Message(m)) => m,
                            _ => continue,
                        };
                        if msg.text.trim().is_empty() {
                            continue;
                        }
                        match self
                            .handle_inbound_with_account(msg.clone(), Some(account_id.clone()))
                            .await {
                            Ok(reply) => {
                                if let Err(e) = self.feishu.send_texts(&account_id, &msg.chat_id, &reply).await {
                                    tracing::warn!("feishu send failed to={}: {e}", msg.chat_id);
                                }
                            }
                            Err(e) if e.starts_with("duplicate:") => {}
                            Err(e) => {
                                let _ = self.feishu.send_texts(&account_id, &msg.chat_id, &format!("处理失败：{e}")).await;
                            }
                        }
                    }
                }
            }
            if self.feishu.get_internal(&account_id).await.is_none() {
                tracing::info!("feishu monitor stopped (account removed) account={account_id}");
                break;
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    }

    // ── 企微账号（handlers 薄透传，注册成功即起 WS 常驻；Agent 无 WS 则 standby） ──

    pub async fn register_wecom(
        &self,
        bot_id: &str,
        secret: &str,
    ) -> Result<WecomAccountPublic, String> {
        let acc = self.wecom.register(bot_id, secret).await?;
        self.spawn_wecom_account(acc.account_id.clone());
        Ok(acc)
    }

    /// Agent 注册/更新（源 `accounts.ts` 双模式；Bot 字段可同传合并）。
    pub async fn register_wecom_agent(
        &self,
        account_id: &str,
        corp_id: &str,
        corp_secret: &str,
        agent_id: &str,
        token: &str,
        encoding_aes_key: &str,
        bot_id: &str,
        secret: &str,
    ) -> Result<WecomAccountPublic, String> {
        let acc = self
            .wecom
            .register_agent(
                account_id,
                corp_id,
                corp_secret,
                agent_id,
                token,
                encoding_aes_key,
                bot_id,
                secret,
            )
            .await?;
        // 有 Bot 才起 WS 常驻；纯 Agent 账号 monitor 会 standby（与源一致）。
        self.spawn_wecom_account(acc.account_id.clone());
        Ok(acc)
    }

    pub async fn list_wecom_accounts(&self) -> Vec<WecomAccountPublic> {
        self.wecom.list_public().await
    }

    pub async fn delete_wecom_account(&self, account_id: &str) -> bool {
        self.wecom.remove_account(account_id).await
    }

    /// 为单个企微账号起 WS 常驻（账号删除即停）。
    pub fn spawn_wecom_account(&self, account_id: String) {
        let this = self.clone();
        tokio::spawn(async move {
            this.wecom_monitor_loop(account_id).await;
        });
    }

    /// 企微 WS 常驻：`aibot_subscribe` 建连 → 收 `aibot_msg_callback` → 跑 turn →
    /// 有回调 `req_id` 用 `aibot_respond_msg` 被动回，否则 `aibot_send_msg` 主动推。
    async fn wecom_monitor_loop(&self, account_id: String) {
        loop {
            let Some(acc) = self.wecom.get_internal(&account_id).await else {
                tracing::info!("wecom monitor stopped (account removed) account={account_id}");
                break;
            };
            let secret = acc.secret.clone().unwrap_or_default();
            if acc.bot_id.trim().is_empty() || secret.trim().is_empty() {
                tracing::warn!("wecom monitor {account_id}: no credentials, standby");
                return;
            }
            let ws_url = acc
                .ws_url
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| wecom::DEFAULT_WS_URL.to_string());
            if let Err(e) = self
                .wecom_monitor_once(&account_id, &ws_url, &acc.bot_id, &secret)
                .await
            {
                tracing::warn!("wecom monitor {account_id} reconnect after error: {e}");
            }
            if self.wecom.get_internal(&account_id).await.is_none() {
                tracing::info!("wecom monitor stopped (account removed) account={account_id}");
                break;
            }
            // 断线 5s 后重建（认证失败则 validated 已在注册期拦掉，这里只做网络抖动重试）。
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        }
    }

    async fn wecom_monitor_once(
        &self,
        account_id: &str,
        ws_url: &str,
        bot_id: &str,
        secret: &str,
    ) -> Result<(), String> {
        let (ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("wecom dial: {e}"))?;
        let (mut sink, mut stream) = ws.split();
        // 订阅。
        let sub = wecom::build_subscribe_frame(bot_id, secret);
        let sub_id = sub
            .get("headers")
            .and_then(|h| h.get("req_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        sink.send(tokio_tungstenite::tungstenite::Message::Text(
            serde_json::to_string(&sub)
                .map_err(|e| format!("subscribe encode: {e}"))?
                .into(),
        ))
        .await
        .map_err(|e| format!("subscribe send: {e}"))?;
        // 出站通道（`WecomService::send_texts` 走常驻，不断开单连接）。
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<serde_json::Value>();
        self.wecom.set_live(account_id, tx).await;
        tracing::info!("wecom monitor started account={account_id}");
        // 心跳。
        let mut heartbeat =
            tokio::time::interval(std::time::Duration::from_secs(wecom::HEARTBEAT_SECS));
        // 等订阅回执（10s）。
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        let authed = async {
            loop {
                let msg = tokio::time::timeout_at(deadline, stream.next())
                    .await
                    .map_err(|_| "wecom subscribe timeout".to_string())?;
                let Some(m) = msg else {
                    return Err("wecom subscribe closed".to_string());
                };
                let m = m.map_err(|e| format!("subscribe recv: {e}"))?;
                let txt = match m {
                    tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                    _ => continue,
                };
                let v: serde_json::Value =
                    serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
                if v.get("cmd").is_some() {
                    continue;
                }
                let rid = v
                    .get("headers")
                    .and_then(|h| h.get("req_id"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                if rid != sub_id {
                    continue;
                }
                let code = v.get("errcode").and_then(|c| c.as_i64()).unwrap_or(-1);
                if code != 0 {
                    let msg = v
                        .get("errmsg")
                        .and_then(|m| m.as_str())
                        .unwrap_or("unknown");
                    return Err(format!("wecom auth failed (errcode={code}): {msg}"));
                }
                return Ok(());
            }
        };
        if let Err(e) = authed.await {
            self.wecom.remove_live(account_id).await;
            return Err(e);
        }
        // 主循环：读推送 + 写出站 + 心跳。
        loop {
            if self.wecom.get_internal(account_id).await.is_none() {
                self.wecom.remove_live(account_id).await;
                return Ok(());
            }
            tokio::select! {
                _ = heartbeat.tick() => {
                    let ping = wecom::build_ping_frame();
                    let text = serde_json::to_string(&ping).unwrap_or_default();
                    if text.is_empty() {
                        continue;
                    }
                    if sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into())).await.is_err() {
                        self.wecom.remove_live(account_id).await;
                        return Err("wecom heartbeat send failed".to_string());
                    }
                }
                Some(out) = rx.recv() => {
                    let text = serde_json::to_string(&out).unwrap_or_default();
                    if text.is_empty() {
                        continue;
                    }
                    if sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into())).await.is_err() {
                        self.wecom.remove_live(account_id).await;
                        return Err("wecom outbound send failed".to_string());
                    }
                }
                msg = stream.next() => {
                    let Some(m) = msg else {
                        self.wecom.remove_live(account_id).await;
                        return Err("wecom connection closed".to_string());
                    };
                    let m = m.map_err(|e| format!("wecom recv: {e}"))?;
                    let txt = match m {
                        tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                        tokio_tungstenite::tungstenite::Message::Ping(p) => {
                            let _ = sink.send(tokio_tungstenite::tungstenite::Message::Pong(p)).await;
                            continue;
                        }
                        tokio_tungstenite::tungstenite::Message::Close(_) => {
                            self.wecom.remove_live(account_id).await;
                            return Err("wecom connection closed".to_string());
                        }
                        _ => continue,
                    };
                    let v: serde_json::Value =
                        serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
                    let cmd = v.get("cmd").and_then(|c| c.as_str()).unwrap_or("");
                    // 原生文件上传和发送通过这条连接匹配回执。
                    if self.wecom.accept_ws_ack(account_id, &v) || cmd.is_empty() {
                        continue;
                    }
                    // 新连接踢旧连接：服务端会先推 `disconnected_event`，直接退出让外层重建。
                    if cmd == "aibot_event_callback" {
                        let evt = v.get("body")
                            .and_then(|b| b.get("event"))
                            .and_then(|e| e.get("eventtype"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("");
                        if evt == "disconnected_event" {
                            self.wecom.remove_live(account_id).await;
                            return Err("wecom disconnected by new connection".to_string());
                        }
                        continue;
                    }
                    if cmd != "aibot_msg_callback" {
                        continue;
                    }
                    let req_id = v.get("headers")
                        .and_then(|h| h.get("req_id"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    let body = v.get("body").cloned().unwrap_or(serde_json::Value::Null);
                    // 事件体（无 msgtype/text）跳过。
                    let msgtype = body.get("msgtype").and_then(|x| x.as_str()).unwrap_or("");
                    if msgtype == "event" || msgtype.is_empty() {
                        continue;
                    }
                    let im = match wecom::parse_wecom_webhook(&v) {
                        Ok(m) => m,
                        Err(_) => continue,
                    };
                    if im.text.trim().is_empty() {
                        continue;
                    }
                    // 跑 turn（单 chat 由 handle_inbound 内串行；带来源账号，审批精准回发）。
                    match self
                        .handle_inbound_with_account(im.clone(), Some(account_id.to_string()))
                        .await {
                        Ok(reply) => {
                            // 优先被动回复（同一 req_id），失败降级主动发送。
                            let chunks = wecom::split_text(&reply, wecom::OUTBOUND_CHUNK_LIMIT);
                            let mut first = true;
                            for c in chunks {
                                if first && !req_id.trim().is_empty() {
                                    let frame = wecom::build_respond_frame(&req_id, &c, true);
                                    let text = serde_json::to_string(&frame).unwrap_or_default();
                                    if !text.is_empty()
                                        && sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into())).await.is_err()
                                    {
                                        let _ = self.wecom.send_texts(account_id, &im.chat_id, &c).await;
                                    }
                                } else {
                                    let _ = self.wecom.send_texts(account_id, &im.chat_id, &c).await;
                                }
                                first = false;
                            }
                        }
                        Err(e) if e.starts_with("duplicate:") => {}
                        Err(e) => {
                            if !req_id.trim().is_empty() {
                                let frame = wecom::build_respond_frame(&req_id, &format!("处理失败：{e}"), true);
                                let text = serde_json::to_string(&frame).unwrap_or_default();
                                if !text.is_empty() {
                                    let _ = sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into())).await;
                                }
                            } else {
                                let _ = self.wecom.send_texts(account_id, &im.chat_id, &format!("处理失败：{e}")).await;
                            }
                        }
                    }
                }
            }
        }
    }

    /// webhook 回调模式的真发兜底：用首个同平台账号向 `chat_id` 主动推送（WS 模式走常驻循环，不走这里）。
    /// 找不到账号时静默跳过（调试形状仍返回 reply，不阻断）。
    pub async fn proactive_send(&self, kind: ChannelKind, chat_id: &str, text: &str) {
        if text.trim().is_empty() || chat_id.trim().is_empty() {
            return;
        }
        match kind {
            ChannelKind::Feishu | ChannelKind::Lark => {
                let accs = self.feishu.list_public().await;
                if let Some(a) = accs.first() {
                    let _ = self.feishu.send_texts(&a.account_id, chat_id, text).await;
                }
            }
            ChannelKind::Wecom => {
                let accs = self.wecom.list_public().await;
                if let Some(a) = accs.first() {
                    let _ = self.wecom.send_texts(&a.account_id, chat_id, text).await;
                }
            }
            _ => {}
        }
    }

    /// 定时任务统一发送入口（对旧项目 `delivery-dispatch` 按通道真发的移植）。
    /// `channel` 取 `feishu/lark/wecom/weixin`（`wechat/wx` 视为微信）；
    /// `to`/`chat_id` 任一非空即为目标（微信侧为收信 user，取 `to` 优先、`chat_id` 兜底）；
    /// `account_id` 缺省时取首个可用账号。返回 `Err` 时调用方记 `not-delivered` 并写明原因。
    pub async fn send_cron_text(
        &self,
        channel: &str,
        to: Option<&str>,
        chat_id: Option<&str>,
        account_id: Option<&str>,
        text: &str,
    ) -> Result<(), String> {
        let destination = self
            .resolve_cron_destination(channel, to, chat_id, account_id)
            .await?;
        self.send_cron_text_to(&destination, text).await
    }

    /// 同一个已解析目标先收正文，再逐个收独立文件消息。
    pub async fn send_cron_content(
        &self,
        channel: &str,
        to: Option<&str>,
        chat_id: Option<&str>,
        account_id: Option<&str>,
        text: &str,
        files: &[PathBuf],
    ) -> Result<CronSendResult, String> {
        let destination = self
            .resolve_cron_destination(channel, to, chat_id, account_id)
            .await?;
        let mut result = CronSendResult::default();
        result.record("正文", self.send_cron_text_to(&destination, text).await);
        for file in files {
            let name = file
                .file_name()
                .map(|name| name.to_string_lossy())
                .unwrap_or_default();
            result.record(&name, self.send_cron_file_to(&destination, file).await);
        }
        Ok(result)
    }

    async fn resolve_cron_destination(
        &self,
        channel: &str,
        to: Option<&str>,
        chat_id: Option<&str>,
        account_id: Option<&str>,
    ) -> Result<CronDestination, String> {
        let ch = channel.trim().to_lowercase();
        let dest = to
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| chat_id.map(str::trim).filter(|s| !s.is_empty()));
        match ch.as_str() {
            "feishu" | "lark" => {
                let chat = match dest {
                    Some(c) => c.to_string(),
                    None => self.last_chat_id_for("feishu").await.ok_or_else(|| {
                        "feishu 缺少目标：请填 chatId/to，或先在该渠道发一条消息（自动取最近会话）"
                            .to_string()
                    })?,
                };
                let account = self.resolve_account_id(&ch, account_id, "feishu").await?;
                Ok(CronDestination::Feishu { account, chat })
            }
            "wecom" | "wecom-app" | "wecom_app" | "qywx" => {
                let chat = match dest {
                    Some(c) => c.to_string(),
                    None => self.last_chat_id_for("wecom").await.ok_or_else(|| {
                        "wecom 缺少目标：请填 chatId/to，或先在该渠道发一条消息（自动取最近会话）"
                            .to_string()
                    })?,
                };
                let account = self
                    .resolve_account_id("wecom", account_id, "wecom")
                    .await?;
                Ok(CronDestination::Wecom { account, chat })
            }
            "weixin" | "wechat" | "wx" => {
                let acc_id = self.resolve_weixin_account_id(account_id).await?;
                let acc = self
                    .weixin
                    .get_internal(&acc_id)
                    .await
                    .ok_or_else(|| "weixin 账号不存在（可能刚被删除）".to_string())?;
                let token = acc
                    .token
                    .clone()
                    .filter(|t| !t.trim().is_empty())
                    .ok_or_else(|| "weixin 账号无 token：请重新扫码绑定".to_string())?;
                let base = acc
                    .base_url
                    .clone()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| weixin::DEFAULT_BASE_URL.to_string());
                let user = dest
                    .map(str::to_string)
                    .or_else(|| acc.user_id.clone().filter(|s| !s.trim().is_empty()))
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        "weixin 缺少目标：请填 to/chatId（收信微信 user）".to_string()
                    })?;
                let context_token = self.weixin.get_context_token(&acc_id, &user).await;
                Ok(CronDestination::Weixin {
                    base,
                    token,
                    user,
                    context_token,
                })
            }
            "" => Err("缺少 channel：请填 feishu/wecom/weixin/webhook 之一".to_string()),
            other => Err(format!(
                "不支持的推送通道：{other}（仅支持 feishu/wecom/weixin/webhook）"
            )),
        }
    }

    async fn send_cron_text_to(
        &self,
        destination: &CronDestination,
        text: &str,
    ) -> Result<(), String> {
        let text = if text.trim().is_empty() {
            "(empty)"
        } else {
            text
        };
        match destination {
            CronDestination::Feishu { account, chat } => self
                .feishu
                .send_texts(account, chat, text)
                .await
                .map_err(|error| format!("feishu 发送失败：{error}")),
            CronDestination::Wecom { account, chat } => self
                .wecom
                .send_texts(account, chat, text)
                .await
                .map_err(|error| format!("wecom 发送失败：{error}")),
            CronDestination::Weixin {
                base,
                token,
                user,
                context_token,
            } => self
                .weixin
                .send_texts(base, Some(token), user, context_token.as_deref(), text)
                .await
                .map_err(|error| format!("weixin 发送失败：{error}")),
        }
    }

    async fn send_cron_file_to(
        &self,
        destination: &CronDestination,
        path: &Path,
    ) -> Result<(), String> {
        match destination {
            CronDestination::Feishu { account, chat } => {
                self.feishu.send_file(account, chat, path).await
            }
            CronDestination::Wecom { account, chat } => {
                self.wecom.send_file(account, chat, path).await
            }
            CronDestination::Weixin {
                base,
                token,
                user,
                context_token,
            } => {
                self.weixin
                    .send_file(base, Some(token), user, context_token.as_deref(), path)
                    .await
            }
        }
    }

    /// 定时推送缺省目标：同平台「最近活跃」绑定的 chatId（源 `delivery.channel = "last"` 语义平替）。
    /// `feishu`/`lark` 视为同一平台（同一套账号与服务）；无绑定返回 `None`。
    async fn last_chat_id_for(&self, platform: &str) -> Option<String> {
        let want = platform.trim().to_lowercase();
        let mut best: Option<Binding> = None;
        for b in self.store.list().await {
            let p = b.platform.as_deref().unwrap_or("").trim().to_lowercase();
            let matched = if want == "feishu" || want == "lark" {
                p == "feishu" || p == "lark"
            } else {
                p == want
            };
            if !matched || b.chat_id.trim().is_empty() {
                continue;
            }
            if best
                .as_ref()
                .map(|cur| b.updated_at_ms > cur.updated_at_ms)
                .unwrap_or(true)
            {
                best = Some(b);
            }
        }
        best.map(|b| b.chat_id)
    }

    async fn resolve_account_id(
        &self,
        channel: &str,
        explicit: Option<&str>,
        label: &str,
    ) -> Result<String, String> {
        if let Some(a) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
            return Ok(a.to_string());
        }
        let first = match channel {
            "wecom" => self
                .wecom
                .list_public()
                .await
                .into_iter()
                .next()
                .map(|a| a.account_id),
            _ => self
                .feishu
                .list_public()
                .await
                .into_iter()
                .next()
                .map(|a| a.account_id),
        };
        first.ok_or_else(|| {
            format!("{label} 无可用账号：请先在渠道页完成绑定（accountId 缺省时取首个账号）")
        })
    }

    async fn resolve_weixin_account_id(&self, explicit: Option<&str>) -> Result<String, String> {
        if let Some(a) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
            return Ok(a.to_string());
        }
        for pub_acc in self.weixin.list_public().await {
            if let Some(inner) = self.weixin.get_internal(&pub_acc.account_id).await {
                if inner
                    .token
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .is_empty()
                {
                    continue;
                }
                return Ok(inner.account_id);
            }
        }
        Err("weixin 无可用账号：请先扫码绑定（accountId 缺省时取首个已登录账号）".to_string())
    }

    pub async fn status_snapshot(&self) -> ChannelStatus {
        ChannelStatus {
            connected: true,
            bindings: self.store.count().await,
            weixin_accounts: self.weixin.list_public().await.len(),
            feishu_accounts: self.feishu.list_public().await.len(),
            wecom_accounts: self.wecom.list_public().await.len(),
            approval_prompt: self.approval_prompt,
            approval_pending: self.approvals.len().await,
            platforms: vec![
                "feishu".to_string(),
                "lark".to_string(),
                "wecom".to_string(),
                "weixin".to_string(),
                "mock".to_string(),
            ],
        }
    }

    pub async fn list_bindings(&self) -> Vec<Binding> {
        self.store.list().await
    }

    fn chat_lock(&self, chat_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        if let Ok(map) = self.locks.lock() {
            if let Some(m) = map.get(chat_id) {
                return m.clone();
            }
        }
        let m = Arc::new(tokio::sync::Mutex::new(()));
        if let Ok(mut map) = self.locks.lock() {
            map.insert(chat_id.to_string(), m.clone());
        }
        m
    }

    /// 入站主入口：白名单 -> 幂等 -> 审批回复短路 -> 绑定 -> 命令/turn -> 回文。
    /// 审批回复不拿 `chat` 串行锁（`turn` 正持有锁在等人工，避免自己等自己死锁）。
    /// webhook 回调模式 `account_id=None`（无来源账号，审批提示走首账号兜底）；
    /// 常驻循环走 `handle_inbound_with_account` 带来源账号，审批提示精准回发。
    pub async fn handle_inbound(&self, msg: IMMessage) -> Result<String, String> {
        self.handle_inbound_with_account(msg, None).await
    }

    pub async fn handle_inbound_with_account(
        &self,
        msg: IMMessage,
        account_id: Option<String>,
    ) -> Result<String, String> {
        let kind = msg.kind()?;
        let dedup_key = format!("{}:{}", kind.as_str(), msg.message_id.trim());
        if dedup_key.trim() == ":" {
            return Err("messageId is required".to_string());
        }
        // 先查绑定做白名单（无绑定=放行，生产建议先配绑定）。
        let existing = self.store.get(&msg.chat_id).await;
        if let Some(b) = existing.as_ref() {
            if !b.is_user_allowed(&msg.user_id) {
                return Err("denied: user not in allowlist".to_string());
            }
        }
        // 幂等（24h 窗 MVP 简化为常驻集，重启清空；审批回复同样幂等防重放）。
        {
            let seen = self.seen.read().await;
            if seen.contains(&dedup_key) {
                return Err(format!("duplicate: {dedup_key}"));
            }
        }
        {
            let mut seen = self.seen.write().await;
            seen.insert(dedup_key);
        }
        // 审批回复短路：同 chat 有在等人工且文本为 Y/N/YS/NS，直接唤醒等 turn，不进新 turn。
        if approval::is_approval_text(&msg.text) && self.approvals.has(&msg.chat_id).await {
            if let Some(tx) = self.approvals.take(&msg.chat_id).await {
                if let Some(reply) = approval::parse_approval_reply(&msg.text) {
                    if reply == ApprovalReply::AcceptForSession {
                        let mut b = self
                            .store
                            .get(&msg.chat_id)
                            .await
                            .unwrap_or_else(|| Binding::new(msg.chat_id.clone()));
                        b.session_approved = true;
                        b.updated_at_ms = types::now_ms();
                        self.store.upsert(b).await;
                    }
                    let label = match reply {
                        ApprovalReply::Accept => "已批准（accept），继续执行",
                        ApprovalReply::AcceptForSession => {
                            "已批准并记住本会话（acceptForSession），同 chat 后续自动放行"
                        }
                        ApprovalReply::Decline => "已拒绝（decline），turn 继续（模型走降级路径）",
                        ApprovalReply::Cancel => "已拒绝并中断（cancel），turn 中断",
                    };
                    let _ = tx.send(reply);
                    return Ok(label.to_string());
                }
                // 理论不可达：`is_approval_text` 为真则必能解析；兜底放回等待避免 turn 永久挂起。
            }
        }
        // 单 chat 串行（审批等待持有此锁，审批回复不进这里故无死锁）。
        let lock = self.chat_lock(&msg.chat_id);
        let _guard = lock.lock().await;
        // 命令优先，不进模型。
        if let Some(reply) = self.handle_command(&msg).await? {
            return Ok(reply);
        }
        // mock 干跑：`text` 以 `mock:` 开头直接回显，不打上游（便于无 app-server 验证链路）。
        if kind == ChannelKind::Mock && msg.text.trim_start().starts_with("mock:") {
            let body = msg.text.trim().to_string();
            return Ok(mock::echo_reply(&body));
        }
        // 常规：跑上游 turn（来源账号透传，审批提示精准回发）。
        let reply = self.run_channel_turn(kind, &msg, account_id).await?;
        Ok(reply)
    }

    /// 聊天命令：`/help/reset/status/model`，未知 `/` 透传（返回 None）。
    async fn handle_command(&self, msg: &IMMessage) -> Result<Option<String>, String> {
        let t = msg.text.trim();
        if !t.starts_with('/') {
            return Ok(None);
        }
        let cmd = t.split_whitespace().next().unwrap_or("/").to_lowercase();
        match cmd.as_str() {
            "/help" => Ok(Some("commands: /help /reset /status /model".to_string())),
            "/reset" => {
                self.store.reset_thread(&msg.chat_id).await;
                Ok(Some("reset ok, new thread on next message".to_string()))
            }
            "/status" => {
                let b = self.store.get(&msg.chat_id).await;
                let tid = b
                    .as_ref()
                    .and_then(|x| x.thread_id.clone())
                    .unwrap_or_else(|| "(none)".to_string());
                Ok(Some(format!("chat={} thread={}", msg.chat_id, tid)))
            }
            "/model" => {
                let parts: Vec<&str> = t.split_whitespace().collect();
                if parts.len() < 2 {
                    return Ok(Some("usage: /model <name>".to_string()));
                }
                let name = parts[1].to_string();
                let mut b = self
                    .store
                    .get(&msg.chat_id)
                    .await
                    .unwrap_or_else(|| Binding::new(msg.chat_id.clone()));
                b.model = Some(name.clone());
                // 命令路径同样补平台归属（msg.platform 恒为小写平台名）。
                if b.platform.is_none() {
                    b.platform = Some(msg.platform.trim().to_lowercase());
                }
                self.store.upsert(b).await;
                Ok(Some(format!("model set to {name}")))
            }
            _ => Ok(None),
        }
    }

    /// 上游 turn：`thread/resume|start + turn/start` 后等 `turn/completed`。
    /// 审批：`approval_prompt=false`（默认）沿用旧语义一律拒绝；`=true` 时
    /// `command/file` 两类转 IM 文本等人回（`Y/N/YS/NS`，180s 超时=拒绝），其余仍拒绝。
    /// `account_id` 为来源账号（常驻循环透传，webhook 为 `None` 走首账号兜底）。
    async fn run_channel_turn(
        &self,
        kind: ChannelKind,
        msg: &IMMessage,
        account_id: Option<String>,
    ) -> Result<String, String> {
        let trigger = kind.trigger();
        let binding = self
            .store
            .get(&msg.chat_id)
            .await
            .unwrap_or_else(|| Binding::new(msg.chat_id.clone()));
        let mut conn = ChannelConn::connect(&self.upstream_ws).await?;
        // 老绑定无平台即回填本次平台（不改 thread，供前端按平台判已连接）。
        if binding.platform.as_deref() != Some(kind.as_str()) && binding.platform.is_none() {
            let mut backfill = binding.clone();
            backfill.platform = Some(kind.as_str().to_string());
            self.store.upsert(backfill).await;
        }
        // thread 恢复或新建。
        // 复用旧线程有两个会永久失败的坑，命中都改成重建（新 threadId 回写绑定）：
        // 1. rollout 已不存在（`no rollout found`）：家目录迁移/清理后旧绑定成死引用，
        //    原样上抛会让该 chat 从此每条消息都「处理失败」，只能靠用户手动 /reset；
        // 2. 旧线程 provider 是 `openai`：resume 会继承线程元数据里的 provider
        //    （`thread_processor.rs` 用 `persisted_metadata.model_provider` 覆盖本次请求），
        //    即使本次请求传 gildata 也白搭，最终仍打 `api.openai.com` 或触发第一方
        //    workspace routing 探测。
        // 只对这两类回落；超时/鉴权/连接断等真故障照旧上抛，不掩盖问题。
        let thread_id = match binding.thread_id.clone() {
            Some(tid) => {
                let resumed = conn
                    .request("thread/resume", serde_json::json!({ "threadId": tid }))
                    .await;
                let reusable = match &resumed {
                    Ok(res) => {
                        let provider = res
                            .get("modelProvider")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if crate::infra::model_provider::is_stale_thread_provider(provider) {
                            tracing::warn!(
                                "channel thread {tid} bound to legacy provider `{provider}`, rebuilding (chat={})",
                                msg.chat_id
                            );
                            false
                        } else {
                            true
                        }
                    }
                    Err(e) if crate::infra::model_provider::is_stale_thread_error(e) => {
                        tracing::warn!(
                            "channel thread {tid} is gone ({e}), rebuilding (chat={})",
                            msg.chat_id
                        );
                        false
                    }
                    Err(e) => return Err(e.clone()),
                };
                if reusable {
                    tid
                } else {
                    self.start_channel_thread(&mut conn, &binding, kind).await?
                }
            }
            None => self.start_channel_thread(&mut conn, &binding, kind).await?,
        };
        let params = serde_json::json!({
            "threadId": thread_id,
            "input": [{"type": "text", "text": msg.text}],
            "turnTrigger": trigger,
            "model": crate::infra::model_provider::resolve_thread_model(None),
        });
        let started = conn.request("turn/start", params).await?;
        let turn_id = started
            .get("turn")
            .and_then(|t| t.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let turn = self
            .wait_turn_with_approval(
                &mut conn,
                &thread_id,
                &turn_id,
                kind,
                &msg.chat_id,
                account_id,
            )
            .await?;
        conn.close().await;
        if let Some(e) = turn_failed(&turn) {
            return Err(e);
        }
        let text = extract_agent_text(&turn);
        if text.trim().is_empty() {
            return Err("empty agent reply".to_string());
        }
        Ok(text)
    }

    /// 新建上游线程并回写绑定（`run_channel_turn` 的首建与陈旧回落共用）。
    ///
    /// provider 取值走 [`crate::infra::model_provider::resolve_thread_model_provider`]，
    /// 但**兜掉 `openai`**：`config.toml` 顶层若被写成 `model_provider = "openai"`，
    /// 直传会让新线程再次落进第一方路径（401 / routing 超时），与本次修复目的相反。
    async fn start_channel_thread(
        &self,
        conn: &mut ChannelConn,
        binding: &Binding,
        kind: ChannelKind,
    ) -> Result<String, String> {
        // explicit 固定 `None`：`Binding.model` 是 `/model` 命令写的，语义上只影响
        // `turn/start.model`，不参与 provider 解析（保持原有行为，避免把裸 slug 当 provider）。
        let provider =
            crate::infra::model_provider::resolve_thread_model_provider(&self.codex_home, None)
                .filter(|v| !crate::infra::model_provider::is_stale_thread_provider(v))
                .unwrap_or_else(|| "gildata".to_string());
        let mut params = serde_json::json!({
            "modelProvider": provider,
            // 与 `modelProvider` 成对下发：`turn/start` 只有 `model`，provider 在建线程时定死。
            "model": crate::infra::model_provider::resolve_thread_model(None),
        });
        if let Some(cwd) = binding.cwd.as_deref() {
            params["cwd"] = serde_json::Value::String(cwd.to_string());
        }
        let res = conn.request("thread/start", params).await?;
        let tid = res
            .get("thread")
            .and_then(|t| t.get("id"))
            .and_then(|v| v.as_str())
            .map(|v| v.to_string())
            .ok_or_else(|| "thread/start missing thread.id".to_string())?;
        // 落绑定（含平台归属；老数据无平台下次同平台消息自动回填）。
        let mut nb = binding.clone();
        nb.thread_id = Some(tid.clone());
        nb.platform = Some(kind.as_str().to_string());
        self.store.upsert(nb).await;
        // 渠道对话初始名只写一次 `xx小Q`：失败只 warn（不阻断首条回复），
        // 已有名（用户改名/AI 标题）的线程标题流会自动跳过覆盖。
        if let Err(e) = conn
            .request(
                "thread/name/set",
                serde_json::json!({ "threadId": tid, "name": kind.display_name() }),
            )
            .await
        {
            tracing::warn!("channel initial thread name failed (thread={tid}): {e}");
        }
        Ok(tid)
    }

    /// 审批提示精准回发：`Some(account)` 用来源账号直发，`None` 走首账号兜底。
    /// `Mock` 无真发通道，直接返回 `Err`（调用方记 warn，仍等 Hub，便于单测）。
    async fn send_approval_prompt(
        &self,
        kind: ChannelKind,
        chat_id: &str,
        account_id: Option<&str>,
        prompt: &str,
    ) -> Result<(), String> {
        let acc = account_id.map(str::trim).filter(|s| !s.is_empty());
        match kind {
            ChannelKind::Feishu | ChannelKind::Lark => {
                if let Some(a) = acc {
                    return self.feishu.send_texts(a, chat_id, prompt).await;
                }
                self.send_cron_text(kind.as_str(), None, Some(chat_id), None, prompt)
                    .await
            }
            ChannelKind::Wecom => {
                if let Some(a) = acc {
                    return self.wecom.send_texts(a, chat_id, prompt).await;
                }
                self.send_cron_text(kind.as_str(), None, Some(chat_id), None, prompt)
                    .await
            }
            ChannelKind::Weixin => {
                if let Some(a) = acc {
                    let Some(inner) = self.weixin.get_internal(a).await else {
                        return Err(format!("weixin account not found: {a}"));
                    };
                    let base = inner
                        .base_url
                        .clone()
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| weixin::DEFAULT_BASE_URL.to_string());
                    let ctok = self.weixin.get_context_token(a, chat_id).await;
                    return self
                        .weixin
                        .send_texts(
                            &base,
                            inner.token.as_deref(),
                            chat_id,
                            ctok.as_deref(),
                            prompt,
                        )
                        .await;
                }
                self.send_cron_text(kind.as_str(), None, Some(chat_id), None, prompt)
                    .await
            }
            ChannelKind::Mock => Err("mock: no proactive channel for approval prompt".to_string()),
        }
    }

    /// 等 `turn/completed`，期间上游反向 `request(id+method)` 按审批开关处理。
    ///
    /// - `approval_prompt=false`：沿用旧语义一律回 `denied`。
    /// - `=true` + 本会话已记住（`session_approved`）：自动回 `accept`。
    /// - `=true` + `command/file` 两类：发 IM 文本等人回，180s 超时按 `decline`。
    /// - 其余方法：仍回 `denied` 并提示去 `web/ui`（缺口显式，不硬做）。
    ///
    /// `account_id` 为来源账号：`Some` 精准回发，`None`（webhook）走首账号兜底。
    async fn wait_turn_with_approval(
        &self,
        conn: &mut ChannelConn,
        thread_id: &str,
        turn_id: &str,
        kind: ChannelKind,
        chat_id: &str,
        account_id: Option<String>,
    ) -> Result<serde_json::Value, String> {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(TURN_WAIT_SECS);
        loop {
            let msg = tokio::time::timeout_at(deadline, conn.stream.next())
                .await
                .map_err(|_| "channels: wait turn/completed timed out".to_string())?;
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
            let v: serde_json::Value =
                serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
            if v.get("id").is_some() && v.get("method").is_some() {
                let rid = v.get("id").cloned().unwrap_or(serde_json::Value::Null);
                let method = v
                    .get("method")
                    .and_then(|m| m.as_str())
                    .unwrap_or("")
                    .to_string();
                let params = v.get("params").cloned().unwrap_or(serde_json::Value::Null);
                if !self.approval_prompt {
                    let _ = conn
                        .send(serde_json::json!({"id": rid, "error": {"code": -32000, "message": "channels: non-interactive, approval denied"}}))
                        .await;
                    continue;
                }
                // 本会话已记住：自动放行，不打扰用户。
                let session = self
                    .store
                    .get(chat_id)
                    .await
                    .map(|b| b.session_approved)
                    .unwrap_or(false);
                if session && approval::is_supported_approval_method(&method) {
                    let _ = conn
                        .send(serde_json::json!({"id": rid, "result": {"decision": "accept"}}))
                        .await;
                    continue;
                }
                if !approval::is_supported_approval_method(&method) {
                    let _ = conn
                        .send(serde_json::json!({"id": rid, "error": {"code": -32000, "message": "channels: approval type not supported in IM, please approve in web/ui"}}))
                        .await;
                    continue;
                }
                // IM 文本人工：先占位再发提示，避免用户抢先回复被当普通消息。
                let (tx, rx) = tokio::sync::oneshot::channel::<ApprovalReply>();
                self.approvals.insert(chat_id, tx).await;
                let prompt =
                    approval::approval_prompt_text(&method, &params, chat_id, APPROVAL_WAIT_SECS);
                // 精准回发：来源账号优先，缺失（webhook）走首账号兜底；mock 无通道仅记日志。
                if let Err(e) = self
                    .send_approval_prompt(kind, chat_id, account_id.as_deref(), &prompt)
                    .await
                {
                    tracing::warn!("channels approval prompt send failed chat={chat_id}: {e}");
                }
                let reply =
                    match tokio::time::timeout(Duration::from_secs(APPROVAL_WAIT_SECS), rx).await {
                        Ok(Ok(r)) => r,
                        _ => {
                            // 超时/发送端丢失：按拒绝处理并清占位，避免后续 Y 误唤醒下一笔。
                            let _ = self.approvals.take(chat_id).await;
                            ApprovalReply::Decline
                        }
                    };
                if reply == ApprovalReply::AcceptForSession {
                    let mut b = self
                        .store
                        .get(chat_id)
                        .await
                        .unwrap_or_else(|| Binding::new(chat_id.to_string()));
                    b.session_approved = true;
                    b.updated_at_ms = types::now_ms();
                    self.store.upsert(b).await;
                }
                let _ = conn
                    .send(serde_json::json!({"id": rid, "result": reply.result_value()}))
                    .await;
                continue;
            }
            let method = v.get("method").and_then(|m| m.as_str()).unwrap_or("");
            if method != "turn/completed" {
                continue;
            }
            let params = v.get("params").cloned().unwrap_or(serde_json::Value::Null);
            let got_thread = params
                .get("threadId")
                .and_then(|t| t.as_str())
                .unwrap_or("");
            let turn = params
                .get("turn")
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            let got_turn = turn.get("id").and_then(|t| t.as_str()).unwrap_or("");
            if got_thread == thread_id && (turn_id.is_empty() || got_turn == turn_id) {
                return Ok(turn);
            }
        }
    }
}

// ── 上游 WS 小客户端（cron executor 同语义，clientInfo 改 channels） ──

struct ChannelConn {
    next_id: u64,
    sink: futures::stream::SplitSink<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
        tokio_tungstenite::tungstenite::Message,
    >,
    stream: futures::stream::SplitStream<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    >,
}

impl ChannelConn {
    async fn connect(url: &str) -> Result<Self, String> {
        let (ws, _) = tokio_tungstenite::connect_async(url)
            .await
            .map_err(|e| format!("dial upstream {url} failed: {e}"))?;
        let (sink, stream) = ws.split();
        let mut conn = Self {
            next_id: 1,
            sink,
            stream,
        };
        let _ = conn
            .request(
                "initialize",
                serde_json::json!({"clientInfo": {"name": "xiaoq-web-channels", "version": "0.1.0"}}),
            )
            .await?;
        conn.notify("initialized", serde_json::Value::Null).await?;
        Ok(conn)
    }

    async fn send(&mut self, v: serde_json::Value) -> Result<(), String> {
        let text = serde_json::to_string(&v).map_err(|e| format!("encode rpc: {e}"))?;
        self.sink
            .send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
            .await
            .map_err(|e| format!("upstream send: {e}"))
    }

    async fn notify(&mut self, method: &str, params: serde_json::Value) -> Result<(), String> {
        self.send(serde_json::json!({"method": method, "params": params}))
            .await
    }

    async fn request(
        &mut self,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(serde_json::json!({"id": id, "method": method, "params": params}))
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
            let v: serde_json::Value =
                serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
            if v.get("id").is_some() && v.get("method").is_some() {
                let rid = v.get("id").cloned().unwrap_or(serde_json::Value::Null);
                let _ = self
                    .send(serde_json::json!({"id": rid, "error": {"code": -32000, "message": "channels: non-interactive, approval denied"}}))
                    .await;
                continue;
            }
            if v.get("id").and_then(|i| i.as_u64()) == Some(id) {
                if let Some(err) = v.get("error") {
                    return Err(format!("rpc {method} error: {err}"));
                }
                return Ok(v.get("result").cloned().unwrap_or(serde_json::Value::Null));
            }
        }
    }

    async fn close(mut self) {
        let _ = self
            .sink
            .send(tokio_tungstenite::tungstenite::Message::Close(None))
            .await;
    }
}

fn extract_agent_text(turn: &serde_json::Value) -> String {
    let mut out = String::new();
    if let Some(items) = turn.get("items").and_then(|i| i.as_array()) {
        for item in items {
            let t = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
            if t == "agentMessage" {
                if let Some(text) = item.get("text").and_then(|t| t.as_str()) {
                    if !out.is_empty() {
                        out.push('\n');
                    }
                    out.push_str(text);
                }
            }
        }
    }
    if out.len() > 4000 {
        out.truncate(4000);
        out.push('…');
    }
    out
}

fn turn_failed(turn: &serde_json::Value) -> Option<String> {
    let status = turn.get("status").and_then(|s| s.as_str()).unwrap_or("");
    if status == "completed" {
        return None;
    }
    let err = turn
        .get("error")
        .map(|e| e.to_string())
        .filter(|e| e != "null" && !e.is_empty());
    Some(err.unwrap_or_else(|| format!("turn status: {status}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn manager() -> ChannelManager {
        ChannelManager::new(
            PathBuf::from("test-web-channels.json"),
            "ws://127.0.0.1:1".to_string(),
            reqwest::Client::new(),
            PathBuf::from("test-codex-home"),
        )
    }

    /// 定时推送缺省目标：取同平台 `updatedAtMs` 最新的绑定（源 `delivery.channel="last"` 语义）。
    /// `lark` 与 `feishu` 同平台互认；其它平台不串味。
    #[tokio::test]
    async fn last_chat_id_prefers_most_recent_binding() {
        // 用临时目录，避免 upsert 落盘污染仓库根目录。
        let dir = tempfile::tempdir().expect("tempdir");
        let m = ChannelManager::new(
            dir.path().join("channels.json"),
            "ws://127.0.0.1:1".to_string(),
            reqwest::Client::new(),
            dir.path().join("codex-home"),
        );
        let mut old_feishu = Binding::new("feishu-old".to_string());
        old_feishu.platform = Some("feishu".to_string());
        old_feishu.updated_at_ms = 1_000;
        let mut new_feishu = Binding::new("feishu-new".to_string());
        new_feishu.platform = Some("lark".to_string());
        new_feishu.updated_at_ms = 2_000;
        let mut wecom = Binding::new("wecom-chat".to_string());
        wecom.platform = Some("wecom".to_string());
        wecom.updated_at_ms = 9_000;
        let mut unowned = Binding::new("legacy-chat".to_string());
        unowned.updated_at_ms = 9_999;
        for b in [old_feishu, new_feishu, wecom, unowned] {
            m.store.upsert(b).await;
        }
        assert_eq!(
            m.last_chat_id_for("feishu").await.as_deref(),
            Some("feishu-new")
        );
        assert_eq!(
            m.last_chat_id_for("lark").await.as_deref(),
            Some("feishu-new")
        );
        assert_eq!(
            m.last_chat_id_for("wecom").await.as_deref(),
            Some("wecom-chat")
        );
        // 老数据无 platform 视为未归属，不参与兜底。
        assert_ne!(
            m.last_chat_id_for("weixin").await.as_deref(),
            Some("legacy-chat")
        );
    }

    #[tokio::test]
    async fn duplicate_is_rejected() {
        let m = manager();
        let msg = IMMessage {
            platform: "mock".to_string(),
            message_id: "dup-1".to_string(),
            chat_id: "chat-dup".to_string(),
            user_id: "u1".to_string(),
            user_name: None,
            text: "mock: hi".to_string(),
        };
        let first = m.handle_inbound(msg.clone()).await;
        assert!(first.is_ok());
        let second = m.handle_inbound(msg).await;
        let e = second.unwrap_err();
        assert!(e.contains("duplicate"));
    }

    #[tokio::test]
    async fn approval_reply_without_pending_is_not_swallowed() {
        // 无在等人工时，`Y` 当普通消息（mock 非 `mock:` 前缀会进 turn 并因上游不可达失败）。
        let m = manager();
        let msg = IMMessage {
            platform: "mock".to_string(),
            message_id: "ap-1".to_string(),
            chat_id: "chat-ap".to_string(),
            user_id: "u1".to_string(),
            user_name: None,
            text: "Y".to_string(),
        };
        let e = m.handle_inbound(msg).await.unwrap_err();
        assert!(!e.contains("已批准"), "{e}");
    }

    #[tokio::test]
    async fn approval_reply_resolves_pending_without_new_turn() {
        let m = manager();
        let chat = "chat-approve-1";
        let (tx, rx) = tokio::sync::oneshot::channel::<ApprovalReply>();
        m.approvals.insert(chat, tx).await;
        let msg = IMMessage {
            platform: "mock".to_string(),
            message_id: "ap-2".to_string(),
            chat_id: chat.to_string(),
            user_id: "u1".to_string(),
            user_name: None,
            text: "Y".to_string(),
        };
        let ok = m.handle_inbound(msg).await.expect("approve");
        assert!(ok.contains("已批准"), "{ok}");
        let got = rx.await.expect("reply");
        assert_eq!(got, ApprovalReply::Accept);
        assert!(!m.approvals.has(chat).await);
    }

    #[tokio::test]
    async fn approval_ys_marks_session_approved() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("web-channels-approval.json");
        let path = file.to_string_lossy().to_string();
        std::mem::forget(dir);
        let m = ChannelManager::new(
            std::path::PathBuf::from(path),
            "ws://127.0.0.1:1".to_string(),
            reqwest::Client::new(),
            std::path::PathBuf::from("test-codex-home"),
        );
        let chat = "chat-approve-ys";
        let (tx, rx) = tokio::sync::oneshot::channel::<ApprovalReply>();
        m.approvals.insert(chat, tx).await;
        let msg = IMMessage {
            platform: "mock".to_string(),
            message_id: "ap-3".to_string(),
            chat_id: chat.to_string(),
            user_id: "u1".to_string(),
            user_name: None,
            text: "YS".to_string(),
        };
        let ok = m.handle_inbound(msg).await.expect("ys");
        assert!(ok.contains("本会话"), "{ok}");
        assert_eq!(rx.await.expect("reply"), ApprovalReply::AcceptForSession);
        let b = m.store.get(chat).await.expect("binding");
        assert!(b.session_approved);
    }

    #[tokio::test]
    async fn telegram_is_disabled() {
        let m = manager();
        let msg = IMMessage {
            platform: "telegram".to_string(),
            message_id: "t1".to_string(),
            chat_id: "c".to_string(),
            user_id: "u".to_string(),
            user_name: None,
            text: "hi".to_string(),
        };
        let e = m.handle_inbound(msg).await.unwrap_err();
        assert!(e.contains("disabled"));
    }

    fn temp_manager() -> ChannelManager {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("web-channels.json");
        // 保住 dir 不被回收：泄漏路径（单测进程内可接受）。
        let path = file.to_string_lossy().to_string();
        std::mem::forget(dir);
        ChannelManager::new(
            std::path::PathBuf::from(path),
            "ws://127.0.0.1:1".to_string(),
            reqwest::Client::new(),
            std::path::PathBuf::from("test-codex-home"),
        )
    }

    #[tokio::test]
    async fn cron_send_rejects_unknown_channel() {
        let m = temp_manager();
        let e = m
            .send_cron_text("sms", Some("x"), None, None, "hi")
            .await
            .unwrap_err();
        assert!(e.contains("不支持"), "{e}");
    }

    #[tokio::test]
    async fn cron_send_needs_dest_and_account_hints() {
        let m = temp_manager();
        let e = m
            .send_cron_text("feishu", None, None, Some("acc-1"), "hi")
            .await
            .unwrap_err();
        assert!(e.contains("缺少目标"), "{e}");
        let e = m
            .send_cron_text("weixin", Some("user-1"), None, None, "hi")
            .await
            .unwrap_err();
        assert!(e.contains("无可用账号"), "{e}");
        let e = m
            .send_cron_text("", Some("x"), None, None, "hi")
            .await
            .unwrap_err();
        assert!(e.contains("缺少 channel"), "{e}");
    }

    #[tokio::test]
    async fn approval_prompt_prefers_source_account() {
        // A：来源账号优先——未知来源账号直接失败，不会误发首账号。
        let m = temp_manager();
        let e = m
            .send_approval_prompt(ChannelKind::Feishu, "c1", Some("no-such-acc"), "hi")
            .await
            .unwrap_err();
        assert!(
            e.contains("not found") || e.contains("无可用账号") || e.contains("凭据"),
            "{e}"
        );
        let e = m
            .send_approval_prompt(ChannelKind::Weixin, "u1", Some("no-such-acc"), "hi")
            .await
            .unwrap_err();
        assert!(e.contains("not found"), "{e}");
        // Mock 无真发通道：明确失败，调用方记 warn 仍等 Hub。
        let e = m
            .send_approval_prompt(ChannelKind::Mock, "c1", None, "hi")
            .await
            .unwrap_err();
        assert!(e.contains("mock"), "{e}");
    }

    #[tokio::test]
    async fn status_exposes_approval_switch() {
        // B：开关与 pending 可观测——`with_approval_prompt` 进 status，`bindings` 带 session。
        let m = temp_manager().with_approval_prompt(true);
        let s = m.status_snapshot().await;
        assert!(s.approval_prompt);
        assert_eq!(s.approval_pending, 0);
        let (tx, _rx) = tokio::sync::oneshot::channel::<ApprovalReply>();
        m.approvals.insert("c-status", tx).await;
        let s = m.status_snapshot().await;
        assert_eq!(s.approval_pending, 1);
    }
}
