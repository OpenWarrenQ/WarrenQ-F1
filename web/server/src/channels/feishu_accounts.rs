//! 飞书账号存储：`web-feishu-accounts.json`（与 `channels_file` 同目录）。
//!
//! 源 `extensions/feishu/src/accounts.ts` 的 Rust 平替（仅落盘/索引语义）。
//! `app_secret` 只存服务端文件，公开列表自动剥离，API 永不回显。

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::types::now_ms;

/// 落盘账号（服务端内部用，含 secret）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFeishuAccount {
    pub account_id: String,
    #[serde(default)]
    pub app_id: String,
    #[serde(default)]
    pub app_secret: Option<String>,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

/// 公开账号（`GET /api/channels/feishu/accounts` 用，无 secret）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeishuAccountPublic {
    pub account_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    pub connected: bool,
}

impl From<&StoredFeishuAccount> for FeishuAccountPublic {
    fn from(s: &StoredFeishuAccount) -> Self {
        Self {
            account_id: s.account_id.clone(),
            app_id: if s.app_id.trim().is_empty() {
                None
            } else {
                Some(s.app_id.clone())
            },
            connected: s
                .app_secret
                .as_deref()
                .map(|t| !t.trim().is_empty())
                .unwrap_or(false),
        }
    }
}

/// JSON 文件存储，常驻内存，写操作同步落盘（沿用 `binding_store.rs` 模式）。
pub struct FeishuAccountStore {
    file: PathBuf,
    inner: tokio::sync::RwLock<HashMap<String, StoredFeishuAccount>>,
}

impl FeishuAccountStore {
    pub fn new(file: PathBuf) -> Self {
        let mut map = HashMap::new();
        for a in load_accounts(&file) {
            map.insert(a.account_id.clone(), a);
        }
        tracing::info!(
            "loaded {} feishu accounts from {}",
            map.len(),
            file.display()
        );
        Self {
            file,
            inner: tokio::sync::RwLock::new(map),
        }
    }

    pub async fn list_public(&self) -> Vec<FeishuAccountPublic> {
        let mut out: Vec<FeishuAccountPublic> = self
            .inner
            .read()
            .await
            .values()
            .map(FeishuAccountPublic::from)
            .collect();
        out.sort_by(|a, b| a.account_id.cmp(&b.account_id));
        out
    }

    pub async fn get(&self, account_id: &str) -> Option<StoredFeishuAccount> {
        self.inner.read().await.get(account_id).cloned()
    }

    pub async fn upsert(&self, mut acc: StoredFeishuAccount) {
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

fn load_accounts(path: &std::path::Path) -> Vec<StoredFeishuAccount> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    if let Ok(list) = serde_json::from_slice::<Vec<StoredFeishuAccount>>(&bytes) {
        return list;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| {
            v.get("accounts")
                .cloned()
                .and_then(|b| serde_json::from_value::<Vec<StoredFeishuAccount>>(b).ok())
        })
        .unwrap_or_default()
}

fn save_accounts(path: &std::path::Path, map: &HashMap<String, StoredFeishuAccount>) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut list: Vec<&StoredFeishuAccount> = map.values().collect();
    list.sort_by(|a, b| a.account_id.cmp(&b.account_id));
    if let Ok(text) = serde_json::to_string_pretty(&list) {
        let _ = std::fs::write(path, text);
    }
}
