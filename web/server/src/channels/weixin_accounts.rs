//! 微信账号存储：`web-weixin-accounts.json`（与 `channels_file` 同目录）。
//!
//! 源 `extensions/openclaw-weixin/src/auth/accounts.ts` 的 Rust 平替（仅落盘/索引语义）。
//! `token` 只存服务端文件，公开列表自动剥离，API 永不回显。

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::types::now_ms;

/// 落盘账号（服务端内部用，含 token）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredWeixinAccount {
    pub account_id: String,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub saved_at: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
}

/// 公开账号（`GET /api/channels/weixin/accounts` 用，无 token）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeixinAccountPublic {
    pub account_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_at: Option<String>,
    pub connected: bool,
}

impl From<&StoredWeixinAccount> for WeixinAccountPublic {
    fn from(s: &StoredWeixinAccount) -> Self {
        Self {
            account_id: s.account_id.clone(),
            user_id: s.user_id.clone(),
            base_url: s.base_url.clone(),
            saved_at: s.saved_at.clone(),
            connected: s
                .token
                .as_deref()
                .map(|t| !t.trim().is_empty())
                .unwrap_or(false),
        }
    }
}

/// JSON 文件存储，常驻内存，写操作同步落盘（沿用 `binding_store.rs` 模式）。
pub struct WeixinAccountStore {
    file: PathBuf,
    inner: tokio::sync::RwLock<HashMap<String, StoredWeixinAccount>>,
}

impl WeixinAccountStore {
    pub fn new(file: PathBuf) -> Self {
        let mut map = HashMap::new();
        for a in load_accounts(&file) {
            map.insert(a.account_id.clone(), a);
        }
        tracing::info!(
            "loaded {} weixin accounts from {}",
            map.len(),
            file.display()
        );
        Self {
            file,
            inner: tokio::sync::RwLock::new(map),
        }
    }

    pub async fn list_public(&self) -> Vec<WeixinAccountPublic> {
        let mut out: Vec<WeixinAccountPublic> = self
            .inner
            .read()
            .await
            .values()
            .map(WeixinAccountPublic::from)
            .collect();
        out.sort_by(|a, b| a.account_id.cmp(&b.account_id));
        out
    }

    /// 本地 token 列表（取码 `local_token_list` 用，最新的 10 个）。
    pub async fn local_token_list(&self) -> Vec<String> {
        let guard = self.inner.read().await;
        let mut all: Vec<StoredWeixinAccount> = guard.values().cloned().collect();
        drop(guard);
        all.sort_by(|a, b| a.account_id.cmp(&b.account_id));
        all.into_iter()
            .rev()
            .filter_map(|a| a.token)
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .take(10)
            .collect()
    }

    pub async fn get(&self, account_id: &str) -> Option<StoredWeixinAccount> {
        self.inner.read().await.get(account_id).cloned()
    }

    pub async fn upsert(&self, mut acc: StoredWeixinAccount) {
        if acc.saved_at.is_none() {
            acc.saved_at = Some(now_ms().to_string());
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

fn load_accounts(path: &std::path::Path) -> Vec<StoredWeixinAccount> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    if let Ok(list) = serde_json::from_slice::<Vec<StoredWeixinAccount>>(&bytes) {
        return list;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| {
            v.get("accounts")
                .cloned()
                .and_then(|b| serde_json::from_value::<Vec<StoredWeixinAccount>>(b).ok())
        })
        .unwrap_or_default()
}

fn save_accounts(path: &std::path::Path, map: &HashMap<String, StoredWeixinAccount>) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut list: Vec<&StoredWeixinAccount> = map.values().collect();
    list.sort_by(|a, b| a.account_id.cmp(&b.account_id));
    if let Ok(bytes) = serde_json::to_vec_pretty(&list) {
        let _ = std::fs::write(path, bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn upsert_strips_token_in_public() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = WeixinAccountStore::new(dir.path().join("web-weixin-accounts.json"));
        store
            .upsert(StoredWeixinAccount {
                account_id: "bot-1".to_string(),
                user_id: Some("u1".to_string()),
                base_url: None,
                saved_at: None,
                token: Some("secret".to_string()),
            })
            .await;
        let list = store.list_public().await;
        assert_eq!(list.len(), 1);
        assert!(list[0].connected);
        let raw =
            std::fs::read_to_string(dir.path().join("web-weixin-accounts.json")).expect("read");
        assert!(raw.contains("secret"));
        let v: serde_json::Value = serde_json::to_value(&list).expect("json");
        assert!(v.to_string().contains("bot-1"));
        assert!(!v.to_string().contains("secret"));
    }
}
