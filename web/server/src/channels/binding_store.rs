//! `chatId -> Binding` 存储：仿 `store/workspace.rs`，JSON 文件实现。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use tokio::sync::RwLock;

use super::types::Binding;

/// JSON 文件存储，常驻内存，写操作同步落盘。
pub struct BindingStore {
    data_file: PathBuf,
    inner: RwLock<HashMap<String, Binding>>,
}

impl BindingStore {
    pub fn new(data_file: PathBuf) -> Self {
        let initial = load_bindings(&data_file);
        tracing::info!(
            "loaded {} channel bindings from {}",
            initial.len(),
            data_file.display()
        );
        let mut map = HashMap::new();
        for b in initial {
            map.insert(b.chat_id.clone(), b);
        }
        Self {
            data_file,
            inner: RwLock::new(map),
        }
    }

    pub async fn get(&self, chat_id: &str) -> Option<Binding> {
        self.inner.read().await.get(chat_id).cloned()
    }

    pub async fn list(&self) -> Vec<Binding> {
        let mut out: Vec<Binding> = self.inner.read().await.values().cloned().collect();
        out.sort_by(|a, b| a.chat_id.cmp(&b.chat_id));
        out
    }

    pub async fn upsert(&self, binding: Binding) {
        let mut map = self.inner.write().await;
        map.insert(binding.chat_id.clone(), binding);
        save_bindings(&self.data_file, &map);
    }

    pub async fn reset_thread(&self, chat_id: &str) {
        let mut map = self.inner.write().await;
        if let Some(b) = map.get_mut(chat_id) {
            b.thread_id = None;
            b.session_approved = false;
            b.updated_at_ms = now_ms();
        } else {
            map.insert(chat_id.to_string(), Binding::new(chat_id.to_string()));
        }
        save_bindings(&self.data_file, &map);
    }

    pub async fn count(&self) -> usize {
        self.inner.read().await.len()
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn load_bindings(path: &Path) -> Vec<Binding> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    // 兼容两种形状：数组或 `{bindings: [...]}`。
    if let Ok(list) = serde_json::from_slice::<Vec<Binding>>(&bytes) {
        return list;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| {
            v.get("bindings")
                .cloned()
                .and_then(|b| serde_json::from_value::<Vec<Binding>>(b).ok())
        })
        .unwrap_or_default()
}

fn save_bindings(path: &Path, map: &HashMap<String, Binding>) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut list: Vec<&Binding> = map.values().collect();
    list.sort_by(|a, b| a.chat_id.cmp(&b.chat_id));
    if let Ok(bytes) = serde_json::to_vec_pretty(&list) {
        let _ = std::fs::write(path, bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn upsert_and_get_roundtrip() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("web-channels.json");
        let store = BindingStore::new(file);
        let mut b = Binding::new("chat1".to_string());
        b.thread_id = Some("thread-1".to_string());
        store.upsert(b).await;
        let got = store.get("chat1").await.expect("exists");
        assert_eq!(got.thread_id.as_deref(), Some("thread-1"));
    }
}
