//! 工作区小表存储：当前 JSON 文件实现。
//!
//! 后续要换 sqlite/其他存储时：把 [`WorkspaceStore`] 的 load/save 换成新后端，
//! handlers 签名不用动（只依赖 `list/create/delete`）。

use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

use std::path::{Path, PathBuf};

use crate::infra::config::DEFAULT_WORKSPACE_NAME;

/// 工作区=工作目录（后端无实体，只存 `{id,name,cwd}` 小表）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    /// 绝对工作目录，对应 `thread.cwd`。
    pub cwd: String,
    #[serde(default)]
    pub created_at: i64,
}

/// 创建请求体。
#[derive(Debug, Deserialize)]
pub struct CreateWorkspace {
    pub name: String,
    pub cwd: String,
}

/// 创建失败原因（handlers 映射为 HTTP 状态码）。
#[derive(Debug)]
pub enum CreateError {
    /// 400
    BadRequest(String),
    /// 409
    Conflict(String),
}

/// JSON 文件存储。`inner` 常驻内存，写操作同步落盘。
pub struct WorkspaceStore {
    data_file: PathBuf,
    inner: RwLock<Vec<Workspace>>,
}

impl WorkspaceStore {
    /// 从 `data_file` 加载（缺文件=空表）。
    pub fn new(data_file: PathBuf) -> Self {
        let initial = load_workspaces(&data_file);
        tracing::info!(
            "loaded {} workspaces from {}",
            initial.len(),
            data_file.display()
        );
        Self {
            data_file,
            inner: RwLock::new(initial),
        }
    }

    /// 列出全部工作区。
    pub async fn list(&self) -> Vec<Workspace> {
        self.inner.read().await.clone()
    }

    /// 新建工作区：校验名字非空、`cwd` 必须存在且为绝对目录；同 `cwd` 拒绝。
    pub async fn create(&self, req: CreateWorkspace) -> Result<Workspace, CreateError> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            return Err(CreateError::BadRequest("name is required".to_string()));
        }
        let cwd = validate_cwd(&req.cwd).map_err(CreateError::BadRequest)?;
        let mut ws = self.inner.write().await;
        if ws.iter().any(|w| w.cwd == cwd) {
            return Err(CreateError::Conflict(
                "workspace with same cwd already exists".to_string(),
            ));
        }
        let item = Workspace {
            id: uuid::Uuid::new_v4().to_string(),
            name,
            cwd,
            created_at: now_secs(),
        };
        ws.push(item.clone());
        let _ = save_workspaces(&self.data_file, &ws);
        Ok(item)
    }

    /// 按 id 删除，不存在返回 false。
    pub async fn delete(&self, id: &str) -> bool {
        let mut ws = self.inner.write().await;
        let before = ws.len();
        ws.retain(|w| w.id != id);
        let removed = ws.len() != before;
        if removed {
            let _ = save_workspaces(&self.data_file, &ws);
        }
        removed
    }

    /// 应用初始化默认工具区：目录建不起返回 `Err`（调用方只 warn，不阻断启动）；
    /// 已有同名或同 `cwd` 返回 `Ok(false)`（幂等跳过），新建返回 `Ok(true)`。
    pub async fn ensure_default_workspace(&self, dir: &Path) -> Result<bool, String> {
        let abs = if dir.is_absolute() {
            dir.to_path_buf()
        } else if let Ok(cwd) = std::env::current_dir() {
            cwd.join(dir)
        } else {
            dir.to_path_buf()
        };
        if let Err(error) = std::fs::create_dir_all(&abs) {
            return Err(format!(
                "create default workspace dir failed {}: {error}",
                abs.display()
            ));
        }
        if !abs.is_dir() {
            return Err(format!(
                "default workspace path is not a directory: {}",
                abs.display()
            ));
        }
        let cwd = abs.to_string_lossy().to_string();
        {
            let ws = self.inner.read().await;
            if ws
                .iter()
                .any(|w| w.name == DEFAULT_WORKSPACE_NAME || w.cwd == cwd)
            {
                return Ok(false);
            }
        }
        let mut ws = self.inner.write().await;
        if ws
            .iter()
            .any(|w| w.name == DEFAULT_WORKSPACE_NAME || w.cwd == cwd)
        {
            return Ok(false);
        }
        let item = Workspace {
            id: uuid::Uuid::new_v4().to_string(),
            name: DEFAULT_WORKSPACE_NAME.to_string(),
            cwd: cwd.clone(),
            created_at: now_secs(),
        };
        ws.push(item);
        if save_workspaces(&self.data_file, &ws) {
            Ok(true)
        } else {
            Err(format!(
                "default workspace created in memory but save failed: {cwd}"
            ))
        }
    }
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn load_workspaces(data_file: &Path) -> Vec<Workspace> {
    let Ok(bytes) = std::fs::read(data_file) else {
        return Vec::new();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_workspaces(data_file: &Path, ws: &[Workspace]) -> bool {
    if let Some(parent) = data_file.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let Ok(bytes) = serde_json::to_vec_pretty(ws) else {
        return false;
    };
    std::fs::write(data_file, bytes).is_ok()
}

/// `cwd` 必须存在且为绝对目录。
fn validate_cwd(raw: &str) -> Result<String, String> {
    let p = PathBuf::from(raw.trim());
    if !p.is_absolute() {
        return Err("cwd must be an absolute path".to_string());
    }
    if !p.exists() {
        return Err(format!("cwd does not exist: {}", p.display()));
    }
    if !p.is_dir() {
        return Err(format!("cwd is not a directory: {}", p.display()));
    }
    Ok(p.to_string_lossy().to_string())
}
