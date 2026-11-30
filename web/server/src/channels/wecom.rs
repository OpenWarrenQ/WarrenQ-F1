//! 企业微信适配器（aibot 智能机器人 WS 长连接，不引官方 SDK）：
//!
//! 源 `extensions/wecom` 的 Rust 平替：
//! `src/utils.ts + register-contract.ts`（`botId/secret` 校验落盘）+
//! `src/const.ts`（`aibot_subscribe/ping/aibot_msg_callback/aibot_send_msg/aibot_respond_msg`）+
//! `src/message-sender.ts`（被动 `aibot_respond_msg` / 主动 `aibot_send_msg` markdown）+
//! `src/channel.ts::sendWeComMessage`（WS 优先 → Agent HTTP 回退）+
//! `src/target.ts::resolveWecomTarget`（to 解析）+
//! `src/agent/api-client.ts::sendText`（markdown 优先、失败降级 text；chat 走 appchat/send）+
//! `src/monitor.ts`（WS 常驻、心跳 30s、单 chat 串行由 `ChannelManager` 保证）。
//!
//! 本文件 = 账号 + WS 帧拼装/解析 + 校验 + 真发送（含 Agent 回退）；常驻循环由 `ChannelManager` 持有。

use super::types::{now_ms, IMMessage};
use super::wecom_accounts::{StoredWecomAccount, WecomAccountPublic, WecomAccountStore};
use base64::Engine;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use tokio::io::AsyncReadExt;
use tokio::sync::{mpsc, oneshot};

/// 默认网关（源 `DefaultWsUrl`）。
pub const DEFAULT_WS_URL: &str = "wss://openws.work.weixin.qq.com";
/// 出站分片上限（源 `TEXT_CHUNK_LIMIT`）。
pub const OUTBOUND_CHUNK_LIMIT: usize = 4000;
/// 校验握手超时 10s（源 `CREDENTIAL_VALIDATE_TIMEOUT_MS`，超时容错放行）。
const VALIDATE_TIMEOUT_SECS: u64 = 10;
/// 心跳间隔 30s（源 `WS_HEARTBEAT_INTERVAL_MS`）。
pub const HEARTBEAT_SECS: u64 = 30;
/// Agent API 端点（源 `const.ts::API_ENDPOINTS`）。
const QY_GET_TOKEN: &str = "https://qyapi.weixin.qq.com/cgi-bin/gettoken";
const QY_SEND_MESSAGE: &str = "https://qyapi.weixin.qq.com/cgi-bin/message/send";
const QY_SEND_APPCHAT: &str = "https://qyapi.weixin.qq.com/cgi-bin/appchat/send";
const QY_UPLOAD_MEDIA: &str = "https://qyapi.weixin.qq.com/cgi-bin/media/upload";
const FILE_MAX_BYTES: u64 = 20 * 1024 * 1024;
const FILE_CHUNK_BYTES: usize = 512 * 1024;
/// Agent HTTP 超时 15s（源 `LIMITS.REQUEST_TIMEOUT_MS`）。
const AGENT_HTTP_TIMEOUT_SECS: u64 = 15;
/// Token 提前刷新 60s（源 `TOKEN_REFRESH_BUFFER_MS`）。
const TOKEN_REFRESH_BUFFER_MS: i64 = 60_000;

/// 出站目标（源 `src/target.ts::WecomTarget`）。
#[derive(Debug, Clone, Default)]
pub struct WecomTarget {
    pub touser: Option<String>,
    pub toparty: Option<String>,
    pub totag: Option<String>,
    pub chatid: Option<String>,
}

/// 去命名空间前缀（源 `target.ts`：wecom/wecom-agent/wechatwork/wework/qywx:）。
pub fn strip_wecom_prefix(raw: &str) -> String {
    let s = raw.trim();
    for p in ["wecom-agent:", "wecom:", "wechatwork:", "wework:", "qywx:"] {
        if s.get(..p.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(p))
        {
            return s[p.len()..].trim().to_string();
        }
    }
    s.to_string()
}

/// 解析原始目标（源 `src/target.ts::resolveWecomTarget` 逐字移植）。
/// party:/dept: → toparty；tag: → totag；group:/chat: → chatid；user: → touser；
/// wr/wc 开头 → chatid；纯数字 → toparty；默认 → touser。
pub fn resolve_wecom_target(raw: &str) -> Option<WecomTarget> {
    let clean = strip_wecom_prefix(raw);
    if clean.is_empty() {
        return None;
    }
    let starts_with_ci = |p: &str| {
        clean
            .get(..p.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(p))
    };
    let cut = |p: &str| clean[p.len()..].trim().to_string();
    if starts_with_ci("party:") {
        let v = cut("party:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            toparty: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("dept:") {
        let v = cut("dept:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            toparty: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("tag:") {
        let v = cut("tag:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            totag: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("group:") {
        let v = cut("group:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            chatid: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("chat:") {
        let v = cut("chat:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            chatid: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("user:") {
        let v = cut("user:");
        if v.is_empty() {
            return None;
        }
        return Some(WecomTarget {
            touser: Some(v),
            ..Default::default()
        });
    }
    if starts_with_ci("wr") || starts_with_ci("wc") {
        return Some(WecomTarget {
            chatid: Some(clean),
            ..Default::default()
        });
    }
    if !clean.is_empty() && clean.chars().all(|c| c.is_ascii_digit()) {
        return Some(WecomTarget {
            toparty: Some(clean),
            ..Default::default()
        });
    }
    Some(WecomTarget {
        touser: Some(clean),
        ..Default::default()
    })
}

/// 解析企微回调：`aibot_msg_callback` 主体 + 通用 `{chatId,text}` 调试形状。
pub fn parse_wecom_webhook(body: &serde_json::Value) -> Result<IMMessage, String> {
    // 标准 WS 回调体直接当 webhook body 用时：`{cmd, body: {msgid/chatid/msgtype/text}}`。
    let inner = body.get("body").unwrap_or(body);
    let msgtype = inner
        .get("msgtype")
        .and_then(|v| v.as_str())
        .unwrap_or("text");
    let message_id = inner
        .get("msgid")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("messageId").and_then(|v| v.as_str()))
        .or_else(|| body.get("message_id").and_then(|v| v.as_str()))
        .unwrap_or("wecom-msg-1")
        .to_string();
    let user_id = inner
        .get("from")
        .and_then(|f| f.get("userid"))
        .and_then(|v| v.as_str())
        .or_else(|| body.get("userId").and_then(|v| v.as_str()))
        .or_else(|| body.get("user_id").and_then(|v| v.as_str()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("wecom-user")
        .to_string();
    // 目标会话：群聊回调带 `chatid`；单聊回调不带，按源 `chatId = body.chatid || body.from.userid`
    // 回退到发送人。否则绑定、分片后续消息、主动推送都会落到假的 "wecom-chat"。
    let chat_id = inner
        .get("chatid")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("chatId").and_then(|v| v.as_str()))
        .or_else(|| body.get("chat_id").and_then(|v| v.as_str()))
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            inner
                .get("from")
                .and_then(|f| f.get("userid"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
        })
        .unwrap_or("wecom-chat")
        .to_string();
    let text = extract_wecom_text(inner, msgtype);
    Ok(IMMessage {
        platform: "wecom".to_string(),
        message_id,
        chat_id,
        user_id,
        user_name: None,
        text,
    })
}

fn extract_wecom_text(body: &serde_json::Value, msgtype: &str) -> String {
    match msgtype {
        "text" => {
            if let Some(s) = body.get("text").and_then(|v| v.as_str()) {
                return s.to_string();
            }
            body.get("text")
                .and_then(|t| t.get("content"))
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string()
        }
        "mixed" => body
            .get("mixed")
            .and_then(|m| m.get("msg_item"))
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|it| {
                        let t = it.get("msgtype").and_then(|v| v.as_str()).unwrap_or("");
                        if t == "text" {
                            it.get("text")
                                .and_then(|x| x.get("content"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                        } else {
                            None
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("")
            })
            .unwrap_or_default(),
        _ => body
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
    }
}

/// 超长按 4000 字符分片（保留旧名兼容）。
/// 对齐源 `chunkMarkdownText`：fence 安全 + 优先换行/空白断行，不硬切代码块。
pub fn split_text(text: &str, limit: usize) -> Vec<String> {
    split_markdown_text(text, limit)
}

/// markdown 感知分片：` ``` ` fence 内不切；窗口内优先换行、其次空白，否则硬切。
pub fn split_markdown_text(text: &str, limit: usize) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= limit {
        return vec![text.to_string()];
    }
    // 先算 fence 区间（字符下标，` ``` ` 配对）。
    let mut fence_spans: Vec<(usize, usize)> = Vec::new();
    {
        let mut open: Option<usize> = None;
        let mut i = 0;
        while i + 2 < chars.len() {
            if chars[i] == '`' && chars[i + 1] == '`' && chars[i + 2] == '`' {
                if let Some(s) = open.take() {
                    fence_spans.push((s, i + 3));
                } else {
                    open = Some(i);
                }
                i += 3;
            } else {
                i += 1;
            }
        }
        if let Some(s) = open {
            fence_spans.push((s, chars.len()));
        }
    }
    let in_fence = |pos: usize| fence_spans.iter().any(|(a, b)| pos >= *a && pos < *b);
    let mut out: Vec<String> = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        if chars.len() - start <= limit {
            out.push(chars[start..].iter().collect());
            break;
        }
        let window_end = start + limit;
        // 窗口内从后往前找安全断点：换行优先（且不在 fence 内），其次空白。
        let mut break_at: Option<usize> = None;
        for p in ((start + 1)..window_end).rev() {
            if chars[p] == '\n' && !in_fence(p) {
                break_at = Some(p + 1);
                break;
            }
        }
        if break_at.is_none() {
            for p in ((start + 1)..window_end).rev() {
                if (chars[p] == ' ' || chars[p] == '\t' || chars[p] == '\r') && !in_fence(p) {
                    break_at = Some(p + 1);
                    break;
                }
            }
        }
        let mut end = break_at.unwrap_or(window_end);
        // 断点落在 fence 内则回退到 fence 起点（避免切断代码块）。
        if in_fence(end.saturating_sub(1)) {
            if let Some((fs, _)) = fence_spans.iter().find(|(a, b)| end > *a && end <= *b) {
                if *fs > start {
                    end = *fs;
                } else {
                    end = window_end;
                }
            }
        }
        if end <= start {
            end = window_end;
        }
        out.push(chars[start..end].iter().collect());
        start = end;
    }
    out
}

fn new_req_id(prefix: &str) -> String {
    format!("{prefix}_{}_{}", now_ms(), uuid::Uuid::new_v4().simple())
}

/// 订阅帧：`{cmd: aibot_subscribe, headers: {req_id}, body: {bot_id, secret}}`。
pub fn build_subscribe_frame(bot_id: &str, secret: &str) -> serde_json::Value {
    serde_json::json!({
        "cmd": "aibot_subscribe",
        "headers": {"req_id": new_req_id("aibot_subscribe")},
        "body": {"bot_id": bot_id, "secret": secret},
    })
}

/// 心跳帧：`{cmd: ping, headers: {req_id}}`。
pub fn build_ping_frame() -> serde_json::Value {
    serde_json::json!({
        "cmd": "ping",
        "headers": {"req_id": new_req_id("ping")},
    })
}

/// 主动发送帧：`{cmd: aibot_send_msg, headers: {req_id}, body: {chatid, msgtype: markdown}}`。
pub fn build_send_frame(chat_id: &str, content: &str) -> serde_json::Value {
    serde_json::json!({
        "cmd": "aibot_send_msg",
        "headers": {"req_id": new_req_id("aibot_send_msg")},
        "body": {"chatid": chat_id, "msgtype": "markdown", "markdown": {"content": content}},
    })
}

/// 被动回复帧：`{cmd: aibot_respond_msg, headers: {req_id}, body: {msgtype: stream}}`。
/// `req_id` 必须透传回调帧的 `headers.req_id`，否则服务端报 846605。
pub fn build_respond_frame(req_id: &str, content: &str, finish: bool) -> serde_json::Value {
    serde_json::json!({
        "cmd": "aibot_respond_msg",
        "headers": {"req_id": req_id},
        "body": {"msgtype": "stream", "stream": {
            "id": format!("stream_{req_id}"),
            "finish": finish,
            "content": content,
        }},
    })
}

type FileAckKey = (String, String);
type FileAcks = Mutex<HashMap<FileAckKey, oneshot::Sender<Value>>>;

struct PendingFileAck<'a> {
    pending: &'a FileAcks,
    key: FileAckKey,
}

impl Drop for PendingFileAck<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&self.key);
        }
    }
}

enum FileRequestError {
    Rejected(String),
    Unconfirmed(String),
}

impl FileRequestError {
    fn message(self) -> String {
        match self {
            Self::Rejected(message) | Self::Unconfirmed(message) => message,
        }
    }
}

fn bot_file_frame(command: &str, body: Value) -> Value {
    serde_json::json!({
        "cmd": command,
        "headers": {"req_id": new_req_id(command)},
        "body": body,
    })
}

fn frame_request_id(frame: &Value) -> Option<&str> {
    frame.pointer("/headers/req_id").and_then(Value::as_str)
}

fn bot_file_ack(frame: Value, command: &str) -> Result<Value, FileRequestError> {
    match frame.get("errcode").and_then(Value::as_i64) {
        Some(0) => Ok(frame),
        Some(code) => Err(FileRequestError::Rejected(format!(
            "企微机器人 {command} 失败（{code}）：{}",
            provider_error(&frame)
        ))),
        None => Err(FileRequestError::Unconfirmed(format!(
            "企微机器人 {command} 回执无有效状态"
        ))),
    }
}

fn provider_error(frame: &Value) -> &str {
    frame
        .get("errmsg")
        .and_then(Value::as_str)
        .unwrap_or("未知错误")
}

async fn read_outbound_file(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = tokio::fs::symlink_metadata(path)
        .await
        .map_err(|error| format!("无法读取企微附件：{error}"))?;
    if !metadata.is_file() {
        return Err("企微附件必须是普通文件".to_string());
    }
    if metadata.len() > FILE_MAX_BYTES {
        return Err("企微附件超过 20 MiB".to_string());
    }
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|error| format!("无法打开企微附件：{error}"))?;
    let mut bytes = Vec::new();
    file.take(FILE_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| format!("无法读取企微附件：{error}"))?;
    if bytes.is_empty() {
        return Err("企微附件不能为空文件".to_string());
    }
    if bytes.len() as u64 > FILE_MAX_BYTES {
        return Err("企微附件超过 20 MiB".to_string());
    }
    Ok(bytes)
}

fn agent_media_multipart(filename: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    let boundary = format!("----WebKitFormBoundary{}", uuid::Uuid::new_v4().simple());
    let filename: String = filename
        .chars()
        .map(|ch| {
            if ch.is_control() || matches!(ch, '"' | '\\') {
                '_'
            } else {
                ch
            }
        })
        .collect();
    // 临时素材接口需要文件名和独立的 filelength，保留原始 UTF-8 文件名。
    let head = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"media\"; filename=\"{filename}\"; filelength={}\r\nContent-Type: application/octet-stream\r\n\r\n",
        bytes.len()
    );
    let tail = format!("\r\n--{boundary}--\r\n");
    let mut body = Vec::with_capacity(head.len() + bytes.len() + tail.len());
    body.extend_from_slice(head.as_bytes());
    body.extend_from_slice(bytes);
    body.extend_from_slice(tail.as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

fn agent_file_message(
    account: &StoredWecomAccount,
    target: WecomTarget,
) -> Result<(&'static str, Value), String> {
    if let Some(chatid) = target.chatid.filter(|chatid| !chatid.trim().is_empty()) {
        return Ok((
            QY_SEND_APPCHAT,
            serde_json::json!({"chatid": chatid, "msgtype": "file"}),
        ));
    }
    let agent_id = account
        .agent_id
        .as_deref()
        .and_then(|id| id.trim().parse::<i64>().ok())
        .ok_or_else(|| "企微自建应用发送附件需要有效的 agentId".to_string())?;
    let mut message = serde_json::Map::new();
    for (key, value) in [
        ("touser", target.touser),
        ("toparty", target.toparty),
        ("totag", target.totag),
    ] {
        if let Some(value) = value.filter(|value| !value.trim().is_empty()) {
            message.insert(key.to_owned(), Value::String(value));
        }
    }
    if message.is_empty() {
        return Err("企微自建应用缺少附件接收人".to_string());
    }
    message.insert("msgtype".to_owned(), Value::String("file".to_owned()));
    message.insert("agentid".to_owned(), Value::from(agent_id));
    Ok((QY_SEND_MESSAGE, Value::Object(message)))
}

/// 企业微信服务：账号 + 常驻连接发送通道（`ChannelManager` 持有）。
pub struct WecomService {
    accounts: WecomAccountStore,
    /// 在线连接的出站通道（`account_id -> tx`，monitor 循环注册，删除/断线即清理）。
    live: tokio::sync::RwLock<
        std::collections::HashMap<String, tokio::sync::mpsc::UnboundedSender<serde_json::Value>>,
    >,
    /// 文件上传和发件需等真实回执，按账号和请求编号关联，不影响现有文本发送。
    file_acks: FileAcks,
    /// Agent access_token 缓存（`corpId:agentId -> (token, expires_at_ms)`，源 `api-client.ts::tokenCaches`）。
    token_cache: tokio::sync::RwLock<std::collections::HashMap<String, (String, i64)>>,
}

impl WecomService {
    pub fn new(channels_file: std::path::PathBuf) -> Self {
        let dir = channels_file
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| std::path::PathBuf::from("."));
        let accounts = WecomAccountStore::new(dir.join("web-wecom-accounts.json"));
        Self {
            accounts,
            live: tokio::sync::RwLock::new(std::collections::HashMap::new()),
            file_acks: Mutex::new(HashMap::new()),
            token_cache: tokio::sync::RwLock::new(std::collections::HashMap::new()),
        }
    }

    pub async fn list_public(&self) -> Vec<WecomAccountPublic> {
        self.accounts.list_public().await
    }

    pub async fn get_internal(&self, account_id: &str) -> Option<StoredWecomAccount> {
        self.accounts.get(account_id).await
    }

    pub async fn remove_account(&self, account_id: &str) -> bool {
        let existed = self.accounts.remove(account_id).await;
        if existed {
            self.remove_live(account_id).await;
        }
        existed
    }

    pub async fn set_live(
        &self,
        account_id: &str,
        tx: tokio::sync::mpsc::UnboundedSender<serde_json::Value>,
    ) {
        self.live.write().await.insert(account_id.to_string(), tx);
    }

    pub async fn remove_live(&self, account_id: &str) {
        self.live.write().await.remove(account_id);
        if let Ok(mut pending) = self.file_acks.lock() {
            pending.retain(|(account, _), _| account != account_id);
        }
    }

    pub fn accept_ws_ack(&self, account_id: &str, frame: &Value) -> bool {
        if matches!(
            frame["cmd"].as_str(),
            Some("aibot_msg_callback" | "aibot_event_callback")
        ) {
            return false;
        }
        let Some(request_id) = frame_request_id(frame) else {
            return false;
        };
        let key = (account_id.to_owned(), request_id.to_owned());
        let sender = self
            .file_acks
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&key));
        if let Some(sender) = sender {
            let _ = sender.send(frame.clone());
            return true;
        }
        false
    }

    /// 注册：非空校验 → WS 握手校验 `botId/secret` → 落盘并返回公开账号。
    /// 握手超时容错放行（源语义：网络抖动不阻断，连接阶段仍会反馈）。
    /// 已有账号则合并保留 Agent 字段（Bot+Agent 可共存，与源 `accounts.ts` 一致）。
    pub async fn register(&self, bot_id: &str, secret: &str) -> Result<WecomAccountPublic, String> {
        let bot_id = bot_id.trim().to_string();
        let secret = secret.trim().to_string();
        if bot_id.is_empty() {
            return Err("请填写企业微信机器人 Bot ID".to_string());
        }
        if secret.is_empty() {
            return Err("请填写企业微信机器人 Secret".to_string());
        }
        self.validate_via_ws(DEFAULT_WS_URL, &bot_id, &secret)
            .await?;
        let prev = self.accounts.get(&bot_id).await;
        let stored = StoredWecomAccount {
            account_id: bot_id.clone(),
            bot_id: bot_id.clone(),
            secret: Some(secret),
            ws_url: prev.as_ref().and_then(|a| a.ws_url.clone()),
            created_at: prev.as_ref().and_then(|a| a.created_at.clone()),
            corp_id: prev.as_ref().and_then(|a| a.corp_id.clone()),
            corp_secret: prev.as_ref().and_then(|a| a.corp_secret.clone()),
            agent_id: prev.as_ref().and_then(|a| a.agent_id.clone()),
            token: prev.as_ref().and_then(|a| a.token.clone()),
            encoding_aes_key: prev.as_ref().and_then(|a| a.encoding_aes_key.clone()),
            receive_id: prev.as_ref().and_then(|a| a.receive_id.clone()),
        };
        self.accounts.upsert(stored).await;
        self.accounts
            .get(&bot_id)
            .await
            .map(|s| WecomAccountPublic::from(&s))
            .ok_or_else(|| "register ok but account missing".to_string())
    }

    /// Agent 注册/更新（源 `accounts.ts::resolveWeComAccountMulti` + `api-client.ts::getAccessToken` 校验）。
    /// `account_id` 为空时用 `botId`（如有）否则 `corpId`；Bot 字段保留合并。
    /// 校验：`gettoken` 换 token 成功即落盘（失败报凭据无效）。
    pub async fn register_agent(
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
        let corp_id = corp_id.trim().to_string();
        let corp_secret = corp_secret.trim().to_string();
        let agent_id = agent_id.trim().to_string();
        if corp_id.is_empty() {
            return Err("请填写企业微信 corpId".to_string());
        }
        if corp_secret.is_empty() {
            return Err("请填写企业微信 corpSecret".to_string());
        }
        // 先换 token 校验凭据（源 getAccessToken 语义）。
        let access = self
            .fetch_agent_token(&corp_id, &corp_secret, &agent_id)
            .await?;
        if access.trim().is_empty() {
            return Err("企微 Agent 凭据无效（换 token 为空）".to_string());
        }
        let aid = account_id.trim();
        let bid = bot_id.trim();
        let acc_id = if !aid.is_empty() {
            aid.to_string()
        } else if !bid.is_empty() {
            bid.to_string()
        } else if !agent_id.is_empty() {
            format!("{corp_id}-{agent_id}")
        } else {
            corp_id.clone()
        };
        let prev = self.accounts.get(&acc_id).await;
        let (prev_bot, prev_secret) = if !bid.is_empty() {
            (bid.to_string(), {
                let s = secret.trim();
                if s.is_empty() {
                    prev.as_ref().and_then(|a| a.secret.clone())
                } else {
                    Some(s.to_string())
                }
            })
        } else {
            (
                prev.as_ref().map(|a| a.bot_id.clone()).unwrap_or_default(),
                prev.as_ref().and_then(|a| a.secret.clone()),
            )
        };
        let stored = StoredWecomAccount {
            account_id: acc_id.clone(),
            bot_id: prev_bot,
            secret: prev_secret,
            ws_url: prev.as_ref().and_then(|a| a.ws_url.clone()),
            created_at: prev.as_ref().and_then(|a| a.created_at.clone()),
            corp_id: Some(corp_id),
            corp_secret: Some(corp_secret),
            agent_id: if agent_id.is_empty() {
                prev.as_ref().and_then(|a| a.agent_id.clone())
            } else {
                Some(agent_id)
            },
            token: {
                let t = token.trim();
                if t.is_empty() {
                    prev.as_ref().and_then(|a| a.token.clone())
                } else {
                    Some(t.to_string())
                }
            },
            encoding_aes_key: {
                let k = encoding_aes_key.trim();
                if k.is_empty() {
                    prev.as_ref().and_then(|a| a.encoding_aes_key.clone())
                } else {
                    Some(k.to_string())
                }
            },
            receive_id: prev.as_ref().and_then(|a| a.receive_id.clone()),
        };
        self.accounts.upsert(stored).await;
        self.accounts
            .get(&acc_id)
            .await
            .map(|s| WecomAccountPublic::from(&s))
            .ok_or_else(|| "register agent ok but account missing".to_string())
    }

    /// WS 握手校验：建连 → 发 `aibot_subscribe` → 等同 `req_id` 前缀的无 `cmd` 回执。
    /// `errcode != 0` 视为凭据无效；超时容错放行。
    async fn validate_via_ws(
        &self,
        ws_url: &str,
        bot_id: &str,
        secret: &str,
    ) -> Result<(), String> {
        use futures::{SinkExt, StreamExt};
        let (ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("连接企微网关失败: {e}"))?;
        let (mut sink, mut stream) = ws.split();
        let frame = build_subscribe_frame(bot_id, secret);
        let req_id = frame
            .get("headers")
            .and_then(|h| h.get("req_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let text = serde_json::to_string(&frame).map_err(|e| format!("subscribe encode: {e}"))?;
        sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
            .await
            .map_err(|e| format!("subscribe send: {e}"))?;
        let deadline =
            tokio::time::Instant::now() + std::time::Duration::from_secs(VALIDATE_TIMEOUT_SECS);
        loop {
            let msg = tokio::time::timeout_at(deadline, stream.next())
                .await
                .map_err(|_| {
                    // 超时容错放行（源 `validateWecomCredentials` 语义）。
                    tracing::warn!("wecom validate timeout, pass-through");
                    "TIMEOUT_PASS".to_string()
                });
            let msg = match msg {
                Err(_) => return Ok(()),
                Ok(m) => m,
            };
            let Some(m) = msg else {
                return Err("校验连接被关闭".to_string());
            };
            let m = m.map_err(|e| format!("validate recv: {e}"))?;
            let txt = match m {
                tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                tokio_tungstenite::tungstenite::Message::Close(_) => {
                    return Err("校验连接被关闭".to_string());
                }
                _ => continue,
            };
            let v: serde_json::Value =
                serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
            // 有 `cmd` 的是推送/事件，不是认证回执，跳过。
            if v.get("cmd").is_some() {
                continue;
            }
            let rid = v
                .get("headers")
                .and_then(|h| h.get("req_id"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if rid != req_id {
                continue;
            }
            let code = v.get("errcode").and_then(|c| c.as_i64()).unwrap_or(-1);
            if code != 0 {
                let msg = v
                    .get("errmsg")
                    .and_then(|m| m.as_str())
                    .unwrap_or("unknown");
                return Err(format!("企微凭据无效 (errcode={code}): {msg}"));
            }
            return Ok(());
        }
    }

    /// 真发送（源 `channel.ts::sendWeComMessage` 等价）：
    /// WS 优先（常驻 `live`，无常驻走临时 WS），不可用时自动回退 Agent HTTP。
    /// `to/chat_id` 先去 `wecom:` 前缀；WS 直接当 chatid 发 markdown；
    /// Agent 按 `resolve_wecom_target` 拆 touser/toparty/totag/chatid，markdown 优先、失败降级 text。
    pub async fn send_texts(
        &self,
        account_id: &str,
        chat_id: &str,
        text: &str,
    ) -> Result<(), String> {
        let raw_to = chat_id.trim();
        if raw_to.is_empty() {
            return Err("wecom 缺少目标：请填 chatId/to".to_string());
        }
        let body = if text.trim().is_empty() {
            "(empty)".to_string()
        } else {
            text.to_string()
        };
        let acc = self
            .accounts
            .get(account_id)
            .await
            .ok_or_else(|| "wecom account not found".to_string())?;
        let stripped = strip_wecom_prefix(raw_to);
        let ws_chat = if stripped.is_empty() {
            raw_to.to_string()
        } else {
            stripped.clone()
        };
        // 常驻在线：直接投递出站队列，由 monitor 循环写同一条 WS（单连接不互踢）。
        {
            let guard = self.live.read().await;
            if let Some(tx) = guard.get(account_id) {
                for c in split_text(&body, OUTBOUND_CHUNK_LIMIT) {
                    tx.send(build_send_frame(&ws_chat, &c))
                        .map_err(|e| format!("wecom live send: {e}"))?;
                }
                return Ok(());
            }
        }
        // 有 Bot 凭据：先试临时 WS（注册后 monitor 起连前的窗口）。
        let secret = acc.secret.clone().unwrap_or_default();
        let has_bot = !acc.bot_id.trim().is_empty() && !secret.trim().is_empty();
        if has_bot {
            let ws_url = acc
                .ws_url
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_WS_URL.to_string());
            match self
                .transient_send(&ws_url, &acc.bot_id, &secret, &ws_chat, &body)
                .await
            {
                Ok(()) => return Ok(()),
                Err(e) => {
                    // 有 Agent 可回退则继续，否则直接报错（与源 WS→Agent 回退一致）。
                    if !acc.has_agent() {
                        return Err(e);
                    }
                    tracing::warn!("wecom ws send failed, fallback to agent: {e}");
                }
            }
        }
        // 回退到 Agent HTTP API（源 `sendAgentText`）。
        if acc.has_agent() {
            return self.agent_send_texts(&acc, &stripped, &body).await;
        }
        if has_bot {
            return Err("wecom WS 发送失败且未配置 Agent 回退".to_string());
        }
        Err("wecom account has no credentials（请配置 Bot 或 Agent）".to_string())
    }

    /// 发送单个文件，通过现有机器人连接或自建应用上传临时素材并投递。
    pub async fn send_file(
        &self,
        account_id: &str,
        chat_id: &str,
        path: &Path,
    ) -> Result<(), String> {
        let ws_chat = strip_wecom_prefix(chat_id.trim());
        if ws_chat.is_empty() {
            return Err("wecom 缺少附件接收目标".to_string());
        }
        let account = self
            .accounts
            .get(account_id)
            .await
            .ok_or_else(|| "wecom account not found".to_string())?;
        let filename = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| "企微附件文件名无效".to_string())?;
        let bytes = read_outbound_file(path).await?;
        let sender = self.live.read().await.get(account_id).cloned();
        if let Some(sender) = sender {
            match self
                .bot_send_file(account_id, &sender, &ws_chat, filename, &bytes)
                .await
            {
                Ok(()) => return Ok(()),
                // 发件帧一旦入队，断线或回执超时都无法确定是否已被服务端处理。
                Err(FileRequestError::Unconfirmed(reason)) => return Err(reason),
                Err(FileRequestError::Rejected(reason)) if !account.has_agent() => {
                    return Err(reason);
                }
                Err(FileRequestError::Rejected(reason)) => {
                    tracing::warn!(%account_id, %reason, "wecom bot file not sent, trying agent");
                }
            }
        }
        if account.has_agent() {
            return self
                .agent_send_file(&account, &ws_chat, filename, &bytes)
                .await;
        }
        if account.has_bot() {
            return Err("企微机器人未连接，无法发送附件".to_string());
        }
        Err("企微账号未配置机器人或自建应用，无法发送附件".to_string())
    }

    async fn bot_send_file(
        &self,
        account_id: &str,
        sender: &mpsc::UnboundedSender<Value>,
        chat: &str,
        filename: &str,
        bytes: &[u8],
    ) -> Result<(), FileRequestError> {
        let request = |cmd, body| self.bot_file_request(account_id, sender, cmd, body);
        let prep_error = |error: FileRequestError| FileRequestError::Rejected(error.message());
        let init = request(
            "aibot_upload_media_init",
            serde_json::json!({
                "type": "file",
                "filename": filename,
                "total_size": bytes.len(),
                "total_chunks": bytes.len().div_ceil(FILE_CHUNK_BYTES),
                "md5": format!("{:x}", md5::compute(bytes)),
            }),
        )
        .await
        .map_err(prep_error)?;
        let upload_id = init
            .pointer("/body/upload_id")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| {
                FileRequestError::Rejected("企微机器人未返回上传会话编号".to_string())
            })?;
        for (index, chunk) in bytes.chunks(FILE_CHUNK_BYTES).enumerate() {
            // 官方 SDK 实际使用 0 基下标。
            request(
                "aibot_upload_media_chunk",
                serde_json::json!({
                    "upload_id": upload_id,
                    "chunk_index": index,
                    "base64_data": base64::engine::general_purpose::STANDARD.encode(chunk),
                }),
            )
            .await
            .map_err(prep_error)?;
        }
        let finish = request(
            "aibot_upload_media_finish",
            serde_json::json!({"upload_id": upload_id}),
        )
        .await
        .map_err(prep_error)?;
        let media_id = finish
            .pointer("/body/media_id")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| {
                FileRequestError::Rejected("企微机器人未返回附件素材编号".to_string())
            })?;
        request(
            "aibot_send_msg",
            serde_json::json!({"chatid": chat, "msgtype": "file", "file": {"media_id": media_id}}),
        )
        .await
        .map(|_| ())
    }

    async fn bot_file_request(
        &self,
        account_id: &str,
        sender: &mpsc::UnboundedSender<Value>,
        command: &str,
        body: Value,
    ) -> Result<Value, FileRequestError> {
        let frame = bot_file_frame(command, body);
        let request_id = frame_request_id(&frame)
            .ok_or_else(|| FileRequestError::Rejected("企微机器人文件请求缺少编号".to_string()))?;
        let key = (account_id.to_owned(), request_id.to_owned());
        let (ack_tx, ack_rx) = oneshot::channel();
        self.file_acks
            .lock()
            .map_err(|_| FileRequestError::Rejected("企微机器人回执队列不可用".to_string()))?
            .insert(key.clone(), ack_tx);
        let _pending = PendingFileAck {
            pending: &self.file_acks,
            key,
        };
        sender
            .send(frame)
            .map_err(|_| FileRequestError::Rejected("企微机器人连接已关闭".to_string()))?;
        let timeout = std::time::Duration::from_secs(VALIDATE_TIMEOUT_SECS);
        let ack = match tokio::time::timeout(timeout, ack_rx).await {
            Ok(Ok(ack)) => ack,
            Ok(Err(_)) => {
                return Err(FileRequestError::Unconfirmed(format!(
                    "企微机器人 {command} 发出后连接已关闭，未确认处理结果"
                )))
            }
            Err(_) => {
                return Err(FileRequestError::Unconfirmed(format!(
                    "企微机器人 {command} 回执超时，未确认处理结果"
                )))
            }
        };
        bot_file_ack(ack, command)
    }

    async fn agent_send_file(
        &self,
        account: &StoredWecomAccount,
        chat: &str,
        filename: &str,
        bytes: &[u8],
    ) -> Result<(), String> {
        let target =
            resolve_wecom_target(chat).ok_or_else(|| "企微自建应用附件接收目标无效".to_string())?;
        let (endpoint, mut message) = agent_file_message(account, target)?;
        let (corp_id, corp_secret) =
            match (account.corp_id.as_deref(), account.corp_secret.as_deref()) {
                (Some(id), Some(secret)) if !id.trim().is_empty() && !secret.trim().is_empty() => {
                    (id, secret)
                }
                _ => return Err("企微自建应用缺少 corpId 或 corpSecret".to_string()),
            };
        let token = self
            .agent_access_token(
                corp_id,
                corp_secret,
                account.agent_id.as_deref().unwrap_or_default(),
            )
            .await
            .map_err(|_| "企微自建应用获取访问凭据失败".to_string())?;
        let client = reqwest::Client::new();
        let timeout = std::time::Duration::from_secs(AGENT_HTTP_TIMEOUT_SECS);
        let (content_type, upload_body) = agent_media_multipart(filename, bytes);
        let uploaded: Value = client
            .post(QY_UPLOAD_MEDIA)
            .query(&[("access_token", token.as_str()), ("type", "file")])
            .header(reqwest::header::CONTENT_TYPE, content_type)
            .body(upload_body)
            .timeout(timeout)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| format!("企微自建应用上传附件失败：{}", error.without_url()))?
            .json()
            .await
            .map_err(|error| format!("企微自建应用上传回执解析失败：{}", error.without_url()))?;
        let media_id = uploaded
            .get("media_id")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .filter(|_| uploaded.get("errcode").and_then(Value::as_i64).unwrap_or(0) == 0)
            .ok_or_else(|| format!("企微自建应用未上传附件：{}", provider_error(&uploaded)))?;
        message["file"] = serde_json::json!({"media_id": media_id});
        let ack: Value = client
            .post(endpoint)
            .query(&[("access_token", token.as_str())])
            .json(&message)
            .timeout(timeout)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| format!("企微自建应用发送附件失败：{}", error.without_url()))?
            .json()
            .await
            .map_err(|error| format!("企微自建应用发送回执解析失败：{}", error.without_url()))?;
        if ack.get("errcode").and_then(Value::as_i64) != Some(0) {
            return Err(format!(
                "企微自建应用发送附件失败：{}",
                provider_error(&ack)
            ));
        }
        if ["invaliduser", "invalidparty", "invalidtag"]
            .iter()
            .any(|key| {
                ack.get(key)
                    .and_then(Value::as_str)
                    .is_some_and(|value| !value.is_empty())
            })
        {
            return Err("企微自建应用附件部分收件人不可达".to_string());
        }
        Ok(())
    }

    /// Agent HTTP 真发（源 `agent/api-client.ts::sendText`）：
    /// chatid 有值走 `appchat/send`，否则走 `message/send`（touser/toparty/totag + agentid）；
    /// markdown 优先，errcode 非 0 降级 text 重发一次。
    async fn agent_send_texts(
        &self,
        acc: &StoredWecomAccount,
        raw_to: &str,
        text: &str,
    ) -> Result<(), String> {
        let target = resolve_wecom_target(raw_to)
            .ok_or_else(|| format!("Cannot resolve outbound target from \"{raw_to}\""))?;
        let corp_id = acc.corp_id.clone().unwrap_or_default();
        let corp_secret = acc.corp_secret.clone().unwrap_or_default();
        if corp_id.trim().is_empty() || corp_secret.trim().is_empty() {
            return Err("wecom agent 缺少 corpId/corpSecret".to_string());
        }
        let agent_label = acc.agent_id.clone().unwrap_or_default();
        let token = self
            .agent_access_token(&corp_id, &corp_secret, &agent_label)
            .await?;
        for chunk in split_text(text, OUTBOUND_CHUNK_LIMIT) {
            self.agent_send_one(&token, acc, &target, &chunk).await?;
        }
        Ok(())
    }

    async fn agent_send_one(
        &self,
        token: &str,
        acc: &StoredWecomAccount,
        target: &WecomTarget,
        text: &str,
    ) -> Result<(), String> {
        let client = reqwest::Client::new();
        let use_chat = target
            .chatid
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let url = if use_chat {
            format!("{QY_SEND_APPCHAT}?access_token={}", Self::urlencode(token))
        } else {
            format!("{QY_SEND_MESSAGE}?access_token={}", Self::urlencode(token))
        };
        // agentid 必填（非群聊时），源 `requireAgentId` 语义。
        let agentid_opt: Option<i64> = if use_chat {
            None
        } else {
            let raw = acc.agent_id.clone().unwrap_or_default();
            let t = raw.trim();
            if t.is_empty() {
                return Err(
                    "wecom agent 缺少 agentId；发送到用户/部门/标签需配 agentId（群聊除外）"
                        .to_string(),
                );
            }
            match t.parse::<i64>() {
                Ok(n) => Some(n),
                Err(_) => {
                    return Err(format!("wecom agent agentId 非法：{t}（需数字）"));
                }
            }
        };
        for msgtype in ["markdown", "text"] {
            let body = if use_chat {
                let chatid = target.chatid.clone().unwrap_or_default();
                serde_json::json!({
                    "chatid": chatid,
                    "msgtype": msgtype,
                    msgtype: { "content": text },
                })
            } else {
                let mut m = serde_json::Map::new();
                if let Some(v) = target.touser.clone() {
                    if !v.trim().is_empty() {
                        m.insert("touser".to_string(), serde_json::Value::String(v));
                    }
                }
                if let Some(v) = target.toparty.clone() {
                    if !v.trim().is_empty() {
                        m.insert("toparty".to_string(), serde_json::Value::String(v));
                    }
                }
                if let Some(v) = target.totag.clone() {
                    if !v.trim().is_empty() {
                        m.insert("totag".to_string(), serde_json::Value::String(v));
                    }
                }
                // 全空时兜底 @all 会炸，源要求至少其一；这里缺失即报错。
                if !m.contains_key("touser")
                    && !m.contains_key("toparty")
                    && !m.contains_key("totag")
                {
                    return Err("wecom agent 缺少接收人：to 解析为空".to_string());
                }
                m.insert(
                    "msgtype".to_string(),
                    serde_json::Value::String(msgtype.to_string()),
                );
                if let Some(aid) = agentid_opt {
                    m.insert(
                        "agentid".to_string(),
                        serde_json::Value::Number(serde_json::Number::from(aid)),
                    );
                }
                m.insert(msgtype.to_string(), serde_json::json!({ "content": text }));
                serde_json::Value::Object(m)
            };
            let resp = client
                .post(url.clone())
                .json(&body)
                .timeout(std::time::Duration::from_secs(AGENT_HTTP_TIMEOUT_SECS))
                .send()
                .await
                .map_err(|e| format!("wecom agent 发送失败：{e}"))?;
            let v: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("wecom agent 回包解析失败：{e}"))?;
            let code = v.get("errcode").and_then(|c| c.as_i64()).unwrap_or(-1);
            if code == 0 {
                // 部分失败（invaliduser/party/tag）按源抛错。
                let iu = v.get("invaliduser").and_then(|x| x.as_str()).unwrap_or("");
                let ip = v.get("invalidparty").and_then(|x| x.as_str()).unwrap_or("");
                let it = v.get("invalidtag").and_then(|x| x.as_str()).unwrap_or("");
                if !iu.is_empty() || !ip.is_empty() || !it.is_empty() {
                    return Err(format!(
                        "send partial failure: invaliduser={iu} invalidparty={ip} invalidtag={it}"
                    ));
                }
                return Ok(());
            }
            // markdown 失败降级 text 一次（源 P1-4 语义），text 再失败才报错。
            if msgtype == "markdown" {
                continue;
            }
            let msg = v
                .get("errmsg")
                .and_then(|m| m.as_str())
                .unwrap_or("unknown");
            return Err(format!("send failed: {code} {msg}"));
        }
        Err("wecom agent 发送失败".to_string())
    }

    /// Agent token（源 `getAccessToken`：缓存 + 60s 提前刷新 + 防并发由 RwLock 粗保证）。
    async fn agent_access_token(
        &self,
        corp_id: &str,
        corp_secret: &str,
        agent_label: &str,
    ) -> Result<String, String> {
        let key = format!(
            "{corp_id}:{}",
            if agent_label.trim().is_empty() {
                "na"
            } else {
                agent_label.trim()
            }
        );
        {
            let g = self.token_cache.read().await;
            if let Some((tok, exp)) = g.get(&key) {
                if !tok.is_empty() && *exp > now_ms() + TOKEN_REFRESH_BUFFER_MS {
                    return Ok(tok.clone());
                }
            }
        }
        self.fetch_agent_token(corp_id, corp_secret, agent_label)
            .await
    }

    /// 直换 token 并写缓存（注册校验与发送共用）。
    async fn fetch_agent_token(
        &self,
        corp_id: &str,
        corp_secret: &str,
        agent_label: &str,
    ) -> Result<String, String> {
        let client = reqwest::Client::new();
        let url = format!(
            "{QY_GET_TOKEN}?corpid={}&corpsecret={}",
            Self::urlencode(corp_id),
            Self::urlencode(corp_secret)
        );
        let resp = client
            .get(url)
            .timeout(std::time::Duration::from_secs(AGENT_HTTP_TIMEOUT_SECS))
            .send()
            .await
            .map_err(|e| format!("企微 Agent 换 token 失败：{e}"))?;
        let v: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("企微 Agent token 回包解析失败：{e}"))?;
        let code = v.get("errcode").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = v
                .get("errmsg")
                .and_then(|m| m.as_str())
                .unwrap_or("unknown");
            return Err(format!("企微 Agent 凭据无效 (errcode={code}): {msg}"));
        }
        let token = v
            .get("access_token")
            .and_then(|t| t.as_str())
            .unwrap_or("")
            .to_string();
        if token.trim().is_empty() {
            return Err("企微 Agent 换 token 为空".to_string());
        }
        let expires_in = v.get("expires_in").and_then(|e| e.as_i64()).unwrap_or(7200);
        let exp = now_ms() + expires_in * 1000;
        let key = format!(
            "{corp_id}:{}",
            if agent_label.trim().is_empty() {
                "na"
            } else {
                agent_label.trim()
            }
        );
        self.token_cache
            .write()
            .await
            .insert(key, (token.clone(), exp));
        Ok(token)
    }

    fn urlencode(s: &str) -> String {
        // corp/token 均为 URL 安全字符，简单替换保留字符即可；避免引入新依赖。
        s.replace('%', "%25")
            .replace(' ', "%20")
            .replace('+', "%2B")
            .replace('&', "%26")
            .replace('=', "%3D")
            .replace('?', "%3F")
            .replace('#', "%23")
    }

    async fn transient_send(
        &self,
        ws_url: &str,
        bot_id: &str,
        secret: &str,
        chat_id: &str,
        text: &str,
    ) -> Result<(), String> {
        use futures::{SinkExt, StreamExt};
        let (ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("wecom dial: {e}"))?;
        let (mut sink, mut stream) = ws.split();
        // 先订阅（拿认证通过后再发）。
        let sub = build_subscribe_frame(bot_id, secret);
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
        let deadline =
            tokio::time::Instant::now() + std::time::Duration::from_secs(VALIDATE_TIMEOUT_SECS);
        // 等订阅回执。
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
            break;
        }
        // 逐片 `aibot_send_msg`，等同 `req_id` 回执。
        for chunk in split_text(text, OUTBOUND_CHUNK_LIMIT) {
            let frame = build_send_frame(chat_id, &chunk);
            let rid = frame
                .get("headers")
                .and_then(|h| h.get("req_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            sink.send(tokio_tungstenite::tungstenite::Message::Text(
                serde_json::to_string(&frame)
                    .map_err(|e| format!("send encode: {e}"))?
                    .into(),
            ))
            .await
            .map_err(|e| format!("wecom send: {e}"))?;
            let deadline =
                tokio::time::Instant::now() + std::time::Duration::from_secs(VALIDATE_TIMEOUT_SECS);
            loop {
                let msg = tokio::time::timeout_at(deadline, stream.next())
                    .await
                    .map_err(|_| "wecom send ack timeout".to_string())?;
                let Some(m) = msg else {
                    return Err("wecom send closed".to_string());
                };
                let m = m.map_err(|e| format!("send recv: {e}"))?;
                let txt = match m {
                    tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
                    _ => continue,
                };
                let v: serde_json::Value =
                    serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
                // 推送帧不是回执，跳过。
                if v.get("cmd").is_some() {
                    continue;
                }
                let ar = v
                    .get("headers")
                    .and_then(|h| h.get("req_id"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                if ar != rid {
                    continue;
                }
                let code = v.get("errcode").and_then(|c| c.as_i64()).unwrap_or(-1);
                if code != 0 {
                    let msg = v
                        .get("errmsg")
                        .and_then(|m| m.as_str())
                        .unwrap_or("unknown");
                    return Err(format!("wecom send failed (errcode={code}): {msg}"));
                }
                break;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bot_file_uses_real_upload_and_message_acks() -> Result<(), Box<dyn std::error::Error>>
    {
        let fixture = tempfile::tempdir()?;
        let service = WecomService::new(fixture.path().join("channels.json"));
        let bytes = vec![7; FILE_CHUNK_BYTES + 1];
        let (sender, mut receiver) = mpsc::unbounded_channel();
        let simulate = async {
            for (index, command) in [
                "aibot_upload_media_init",
                "aibot_upload_media_chunk",
                "aibot_upload_media_chunk",
                "aibot_upload_media_finish",
                "aibot_send_msg",
            ]
            .into_iter()
            .enumerate()
            {
                let frame: Value = receiver
                    .recv()
                    .await
                    .ok_or_else(|| std::io::Error::other("missing frame"))?;
                assert_eq!(frame["cmd"], command);
                let request_id = frame_request_id(&frame)
                    .ok_or_else(|| std::io::Error::other("missing req_id"))?;
                let body = &frame["body"];
                let ack_data = match index {
                    0 => {
                        assert_eq!(body["filename"], "行情 报告.csv");
                        assert_eq!(body["total_size"], bytes.len());
                        assert_eq!(body["total_chunks"], 2);
                        assert_eq!(body["md5"], format!("{:x}", md5::compute(&bytes)));
                        serde_json::json!({"upload_id": "upload"})
                    }
                    1 | 2 => {
                        let data = body["base64_data"]
                            .as_str()
                            .ok_or_else(|| std::io::Error::other("missing chunk"))?;
                        let chunk = base64::engine::general_purpose::STANDARD.decode(data)?;
                        assert_eq!(body["upload_id"], "upload");
                        assert_eq!(body["chunk_index"], index - 1);
                        assert_eq!(chunk.len(), if index == 1 { FILE_CHUNK_BYTES } else { 1 });
                        assert!(chunk.iter().all(|byte| *byte == 7));
                        serde_json::json!({})
                    }
                    3 => {
                        assert_eq!(body["upload_id"], "upload");
                        serde_json::json!({"media_id": "file-id"})
                    }
                    _ => {
                        assert_eq!(
                            *body,
                            serde_json::json!({
                                "chatid": "chat",
                                "msgtype": "file",
                                "file": {"media_id": "file-id"},
                            })
                        );
                        serde_json::json!({})
                    }
                };
                assert!(!service.accept_ws_ack(
                    "other-account",
                    &serde_json::json!({
                        "headers": {"req_id": request_id}, "errcode": 9,
                    })
                ));
                assert!(!service.accept_ws_ack(
                    "bot",
                    &serde_json::json!({
                        "cmd": "aibot_msg_callback", "headers": {"req_id": request_id},
                    })
                ));
                assert!(service.accept_ws_ack(
                    "bot",
                    &serde_json::json!({
                        "cmd": command,
                        "headers": {"req_id": request_id}, "errcode": 0, "body": ack_data,
                    })
                ));
            }
            Ok::<_, Box<dyn std::error::Error>>(())
        };
        let (sent, simulated) = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            tokio::join!(
                service.bot_send_file("bot", &sender, "chat", "行情 报告.csv", &bytes),
                simulate,
            )
        })
        .await?;
        simulated?;
        sent.map_err(|error| std::io::Error::other(error.message()))?;
        Ok(())
    }

    #[test]
    fn bot_file_send_requires_definitive_response_status() {
        assert!(matches!(
            bot_file_ack(serde_json::json!({"errcode": 9}), "aibot_send_msg"),
            Err(FileRequestError::Rejected(_))
        ));
        assert!(matches!(
            bot_file_ack(serde_json::json!({"body": {}}), "aibot_send_msg"),
            Err(FileRequestError::Unconfirmed(_))
        ));
    }

    #[test]
    fn agent_file_contract_preserves_filename_and_target_scope(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let bytes = [0x00, 0xff, 0x40];
        let (content_type, body) = agent_media_multipart("行情\"\r\n.csv", &bytes);
        assert!(content_type.starts_with("multipart/form-data; boundary="));
        assert!(String::from_utf8_lossy(&body)
            .contains("name=\"media\"; filename=\"行情___.csv\"; filelength=3"));
        assert!(body.windows(bytes.len()).any(|part| part == bytes));
        let account =
            serde_json::from_value(serde_json::json!({"accountId":"agent", "agentId":"42"}))?;
        let user = WecomTarget {
            touser: Some("用户一".to_owned()),
            ..Default::default()
        };
        assert_eq!(
            agent_file_message(&account, user)?,
            (
                QY_SEND_MESSAGE,
                serde_json::json!({"touser":"用户一","agentid":42,"msgtype":"file"})
            )
        );
        let group = WecomTarget {
            chatid: Some("group".to_owned()),
            ..Default::default()
        };
        assert_eq!(
            agent_file_message(&account, group)?,
            (
                QY_SEND_APPCHAT,
                serde_json::json!({"chatid":"group","msgtype":"file"})
            )
        );
        assert_eq!(
            resolve_wecom_target("wecom:用户一")
                .and_then(|target| target.touser)
                .as_deref(),
            Some("用户一")
        );
        Ok(())
    }

    #[test]
    fn debug_shape() {
        let v = serde_json::json!({"chatId": "c1", "text": "hi"});
        let m = parse_wecom_webhook(&v).expect("parse");
        assert_eq!(m.chat_id, "c1");
        assert_eq!(m.text, "hi");
    }

    #[test]
    fn callback_shape() {
        let v = serde_json::json!({
            "cmd": "aibot_msg_callback",
            "headers": {"req_id": "r1"},
            "body": {
                "msgid": "m1",
                "chatid": "chat1",
                "chattype": "single",
                "from": {"userid": "u1"},
                "msgtype": "text",
                "text": {"content": "hello"}
            }
        });
        let m = parse_wecom_webhook(&v).expect("parse");
        assert_eq!(m.message_id, "m1");
        assert_eq!(m.chat_id, "chat1");
        assert_eq!(m.text, "hello");
    }

    /// 单聊回调不带 `chatid`（源 monitor.ts: `chatId = body.chatid || body.from.userid`）。
    #[test]
    fn single_chat_without_chatid_falls_back_to_userid() {
        let v = serde_json::json!({
            "cmd": "aibot_msg_callback",
            "headers": {"req_id": "r1"},
            "body": {
                "msgid": "m2",
                "chattype": "single",
                "from": {"userid": "zhangsan"},
                "msgtype": "text",
                "text": {"content": "hi"}
            }
        });
        let m = parse_wecom_webhook(&v).expect("parse");
        assert_eq!(m.chat_id, "zhangsan");
        assert_eq!(m.user_id, "zhangsan");
    }

    #[test]
    fn send_frame_shape() {
        let f = build_send_frame("c1", "hi");
        assert_eq!(
            f.get("cmd").and_then(|v| v.as_str()),
            Some("aibot_send_msg")
        );
    }

    #[test]
    fn target_shapes() {
        // 源 `target.ts` 等价：显式前缀 + 启发式。
        let t = resolve_wecom_target("party:1").expect("party");
        assert_eq!(t.toparty.as_deref(), Some("1"));
        let t = resolve_wecom_target("tag:tag1").expect("tag");
        assert_eq!(t.totag.as_deref(), Some("tag1"));
        let t = resolve_wecom_target("group:wr123").expect("group");
        assert_eq!(t.chatid.as_deref(), Some("wr123"));
        let t = resolve_wecom_target("wecom:zhangsan").expect("ns");
        assert_eq!(t.touser.as_deref(), Some("zhangsan"));
        let t = resolve_wecom_target("wrAbc").expect("wr");
        assert_eq!(t.chatid.as_deref(), Some("wrAbc"));
        let t = resolve_wecom_target("1").expect("digits");
        assert_eq!(t.toparty.as_deref(), Some("1"));
        let t = resolve_wecom_target("user:1001").expect("user");
        assert_eq!(t.touser.as_deref(), Some("1001"));
        assert!(resolve_wecom_target("   ").is_none());
    }

    #[test]
    fn split_prefers_newline() {
        let text = format!("{}b", "a\n".repeat(10));
        let chunks = split_text(&text, 10);
        assert!(!chunks.is_empty());
        assert!(chunks.join("").len() >= text.len() - 4);
    }
}
