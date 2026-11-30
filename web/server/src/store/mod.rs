//! 工作区小表存储：当前 JSON 文件实现。
//!
//! 后续换 sqlite 时只改这里（`workspace.rs` 的 load/save），handlers 签名不用动。

pub mod workspace;

pub use workspace::{CreateError, CreateWorkspace, WorkspaceStore};
