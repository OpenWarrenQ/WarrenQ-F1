//! 企业微信账号存储：`web-wecom-accounts.json`（与 `channels_file` 同目录）。
//!
//! 源 `extensions/wecom/src/utils.ts + accounts.ts` 的 Rust 平替（仅落盘/索引语义）。
//! `secret` 只存服务端文件，公开列表自动剥离，API 永不回显。

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::types::now_ms;

/// 落盘账号（服务端内部用，含 secret）。
/// 对齐源 `extensions/wecom/src/utils.ts + accounts.ts`：
/// Bot（botId/secret/websocket）+ Agent（corpId/corpSecret/agentId/token/encodingAESKey）可共存，
/// WS 优先、Agent HTTP 回退（见 `wecom.rs::send_texts`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredWecomAccount {
    pub account_id: String,
    #[serde(default)]
    pub bot_id: String,
    #[serde(default)]
    pub secret: Option<String>,
    #[serde(default)]
    pub ws_url: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub corp_id: Option<String>,
    #[serde(default)]
    pub corp_secret: Option<String>,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub encoding_aes_key: Option<String>,
    #[serde(default)]
    pub receive_id: Option<String>,
}

impl StoredWecomAccount {
    pub fn has_bot(&self) -> bool {
        !self.bot_id.trim().is_empty()
            && self
                .secret
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
    }
    pub fn has_agent(&self) -> bool {
        self.corp_id
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
            && self
                .corp_secret
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
    }
}

/// 公开账号（`GET /api/channels/wecom/accounts` 用，无 secret/corpSecret）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WecomAccountPublic {
    pub account_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    pub connected: bool,
    #[serde(default)]
    pub has_bot: bool,
    #[serde(default)]
    pub has_agent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corp_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
}

impl From<&StoredWecomAccount> for WecomAccountPublic {
    fn from(s: &StoredWecomAccount) -> Self {
        let has_bot = s.has_bot();
        let has_agent = s.has_agent();
        Self {
            account_id: s.account_id.clone(),
            bot_id: if s.bot_id.trim().is_empty() {
                None
            } else {
                Some(s.bot_id.clone())
            },
            connected: has_bot || has_agent,
            has_bot,
            has_agent,
            corp_id: s.corp_id.clone().filter(|v| !v.trim().is_empty()),
            agent_id: s.agent_id.clone().filter(|v| !v.trim().is_empty()),
        }
    }
}

/// JSON 文件存储，常驻内存，写操作同步落盘。
pub struct WecomAccountStore {
    file: PathBuf,
    inner: tokio::sync::RwLock<HashMap<String, StoredWecomAccount>>,
}

impl WecomAccountStore {
    pub fn new(file: PathBuf) -> Self {
        let mut map = HashMap::new();
        for a in load_accounts(&file) {
            map.insert(a.account_id.clone(), a);
        }
        tracing::info!(
            "loaded {} wecom accounts from {}",
            map.len(),
            file.display()
        );
        Self {
            file,
            inner: tokio::sync::RwLock::new(map),
        }
    }

    pub async fn list_public(&self) -> Vec<WecomAccountPublic> {
        let mut out: Vec<WecomAccountPublic> = self
            .inner
            .read()
            .await
            .values()
            .map(WecomAccountPublic::from)
            .collect();
        out.sort_by(|a, b| a.account_id.cmp(&b.account_id));
        out
    }

    pub async fn get(&self, account_id: &str) -> Option<StoredWecomAccount> {
        self.inner.read().await.get(account_id).cloned()
    }

    pub async fn upsert(&self, mut acc: StoredWecomAccount) {
        if acc.created_at.is_none() {
            acc.created_at = Some(now_ms().to_string());
        }
        let mut map = self.inner.write().await;
        map.insert(acc.account_id.clone(), acc);
        save_accounts(&self.file, &map);
    }

    pub async fn remove(&self, account_id: &str) -> bool {
        let mut map = self.inner.write().await;
        let existed = map.remove(account_id).is_some();
        if existed {
            save_accounts(&self.file, &map);
        }
        existed
    }
}

fn load_accounts(path: &std::path::Path) -> Vec<StoredWecomAccount> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    if let Ok(list) = serde_json::from_slice::<Vec<StoredWecomAccount>>(&bytes) {
        return list;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| {
            v.get("accounts")
                .cloned()
                .and_then(|b| serde_json::from_value::<Vec<StoredWecomAccount>>(b).ok())
        })
        .unwrap_or_default()
}

fn save_accounts(path: &std::path::Path, map: &HashMap<String, StoredWecomAccount>) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut list: Vec<&StoredWecomAccount> = map.values().collect();
    list.sort_by(|a, b| a.account_id.cmp(&b.account_id));
    if let Ok(text) = serde_json::to_string_pretty(&list) {
        let _ = std::fs::write(path, text);
    }
}
