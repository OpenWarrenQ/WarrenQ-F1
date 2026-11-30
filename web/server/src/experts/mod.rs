//! 专家本地源模块：目录源 + 注册表 + 近期表 + 三态匹配 + 云端代理 + 安装器（生产级）。

pub mod cloud;
pub mod install;
pub mod matcher;
pub mod store;
pub mod types;

pub use cloud::{bearer_of, download_by_slug, fetch_categories, fetch_list, fetch_summon_skills};
pub use install::install_package;
pub use matcher::{match_skills, normalize_disabled};
pub use store::{validate_slug, ExpertStore};
pub use types::LocalExpertRecord;
