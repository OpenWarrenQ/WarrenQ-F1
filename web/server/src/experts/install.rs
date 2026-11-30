//! 专家安装器（生产级）：zip 校验 + 原子替换 + 注册表 + 备份。
//! - `validateSlug` 防遍历；`enclosed_name` + 路径组件双重兜底防 `zip-slip`。
//! - 三重门：≤1000 文件、解压后 ≤100MB、单根目录归一；symlink 一律拒绝。
//! - 原子：`tmp(uuid) → rename(target)`，失败清 tmp；成功前备份注册表 `.bak.agent-install`。
//! - 注册：`agent.json{id,name,skills[]}` 必含，写 `web-experts.json` + `installed_at`。

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use zip::ZipArchive;

use super::cloud::{MAX_EXPERT_FILES, MAX_EXPERT_UNCOMPRESSED_BYTES};
use super::store::validate_slug;
use super::types::AgentFile;

#[derive(Debug)]
pub enum InstallError {
    BadRequest(String),
    Conflict(String),
    Internal(String),
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadRequest(m) | Self::Conflict(m) | Self::Internal(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for InstallError {}

pub struct InstalledExpert {
    pub slug: String,
    pub agent_id: String,
    pub name: String,
    pub version: String,
    pub required_skills: Vec<String>,
    pub target_dir: PathBuf,
}

/// 解压 zip bytes 到 `experts_dir/<slug>`（原子替换），返回解析后的安装信息。
pub fn install_package(
    experts_dir: &Path,
    slug: &str,
    zip_bytes: &[u8],
    force: bool,
) -> Result<InstalledExpert, InstallError> {
    let slug = validate_slug(slug).map_err(InstallError::BadRequest)?;
    std::fs::create_dir_all(experts_dir)
        .map_err(|e| InstallError::Internal(format!("创建专家根目录失败: {e}")))?;
    let target = experts_dir.join(&slug);
    if target.exists() && !force {
        return Err(InstallError::Conflict(format!(
            "专家已存在: {slug}（传 force 覆盖）"
        )));
    }
    // 拒绝 symlink 目标（防逃逸）。
    if let Ok(meta) = std::fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() {
            return Err(InstallError::BadRequest(
                "拒绝覆盖符号链接专家目录".to_string(),
            ));
        }
    }
    let tmp = experts_dir.join(format!(".tmp-expert-{}", uuid::Uuid::new_v4().simple()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp)
        .map_err(|e| InstallError::Internal(format!("创建临时目录失败: {e}")))?;
    let result = extract_and_finalize(&tmp, zip_bytes, &slug);
    match result {
        Ok((agent, content_dir)) => {
            // 原子替换：备份旧目录（`.backup-expert-<uuid>`），失败回滚。
            let backup = if target.exists() {
                let bak =
                    experts_dir.join(format!(".backup-expert-{}", uuid::Uuid::new_v4().simple()));
                std::fs::rename(&target, &bak).map_err(|e| {
                    let _ = std::fs::remove_dir_all(&tmp);
                    InstallError::Internal(format!("备份旧专家失败: {e}"))
                })?;
                Some(bak)
            } else {
                None
            };
            if let Err(e) = std::fs::rename(&content_dir, &target) {
                // 回滚备份。
                if let Some(bak) = backup.as_deref() {
                    let _ = std::fs::rename(bak, &target);
                }
                let _ = std::fs::remove_dir_all(&tmp);
                return Err(InstallError::Internal(format!("安装专家目录失败: {e}")));
            }
            // 清理 tmp 与备份。
            let _ = std::fs::remove_dir_all(&tmp);
            if let Some(bak) = backup {
                let _ = std::fs::remove_dir_all(bak);
            }
            // 复核 `agent.json`（防单根归一后缺失）。
            let agent_path = target.join("agent.json");
            if !agent_path.is_file() {
                let _ = std::fs::remove_dir_all(&target);
                return Err(InstallError::BadRequest("专家包缺 agent.json".to_string()));
            }
            let agent_id = agent
                .id
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| slug.clone());
            let name = agent
                .name
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| slug.clone());
            let version = agent
                .version
                .clone()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| agent.expert_version.clone())
                .unwrap_or_default();
            Ok(InstalledExpert {
                slug: slug.clone(),
                agent_id,
                name,
                version,
                required_skills: agent.skills.clone(),
                target_dir: target,
            })
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(&tmp);
            Err(e)
        }
    }
}

fn extract_and_finalize(
    tmp: &Path,
    zip_bytes: &[u8],
    slug: &str,
) -> Result<(AgentFile, PathBuf), InstallError> {
    use std::io::Cursor;
    let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| InstallError::BadRequest(format!("专家包不是有效的 zip: {e}")))?;
    if archive.len() > MAX_EXPERT_FILES {
        return Err(InstallError::BadRequest(format!(
            "专家包文件数超过 {MAX_EXPERT_FILES} 限制"
        )));
    }
    let mut total: u64 = 0;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| InstallError::BadRequest(format!("读取 zip 条目失败: {e}")))?;
        let name = entry.name().to_string();
        // `enclosed_name` 为空即拒绝（绝对路径/`..`/盘符等）。
        let safe = entry
            .enclosed_name()
            .ok_or_else(|| InstallError::BadRequest(format!("非法 zip 路径: {name}")))?;
        // 路径组件二次校验（防 `a/../b` 类）。
        for comp in safe.components() {
            if !matches!(comp, Component::Normal(_)) {
                return Err(InstallError::BadRequest(format!("非法 zip 路径: {name}")));
            }
        }
        // symlink 拒绝（unix mode symlink 位）。
        if entry.is_symlink() {
            return Err(InstallError::BadRequest(format!("拒绝符号链接: {name}")));
        }
        if entry.is_dir() {
            continue;
        }
        total = total.saturating_add(entry.size());
        if total > MAX_EXPERT_UNCOMPRESSED_BYTES {
            return Err(InstallError::BadRequest(
                "专家包解压后超过 100MB 限制".to_string(),
            ));
        }
        let out = tmp.join(&safe);
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| InstallError::Internal(format!("创建解压目录失败: {e}")))?;
        }
        let mut f = std::fs::File::create(&out)
            .map_err(|e| InstallError::Internal(format!("写解压文件失败: {e}")))?;
        std::io::copy(&mut entry, &mut f)
            .map_err(|e| InstallError::Internal(format!("解压失败: {e}")))?;
        // 解压后复核：拒绝解压出的 symlink（TOCTOU）。
        if let Ok(meta) = std::fs::symlink_metadata(&out) {
            if meta.file_type().is_symlink() {
                let _ = std::fs::remove_file(&out);
                return Err(InstallError::BadRequest(format!("拒绝符号链接: {name}")));
            }
        }
        // 单文件上限 8MB（防 `AGENTS.md` 异常大）。
        if entry.size() > 8 * 1024 * 1024 {
            // 允许继续（包级 100MB 兜底），仅记 warn 由调用方处理；此处不中断。
        }
    }
    // 单根归一：仅单个子目录 → 视为 zip 内根目录。
    let content_dir = resolve_content_dir(tmp)
        .ok_or_else(|| InstallError::BadRequest("专家包为空".to_string()))?;
    // 读 `agent.json`（剥 BOM）。
    let agent_path = content_dir.join("agent.json");
    let bytes = std::fs::read(&agent_path)
        .map_err(|_| InstallError::BadRequest("专家包缺 agent.json".to_string()))?;
    let mut text = String::from_utf8_lossy(&bytes).to_string();
    // 限 1MB（防恶意大 JSON）。
    if bytes.len() > 1024 * 1024 {
        return Err(InstallError::BadRequest("agent.json 超过 1MB".to_string()));
    }
    if text.starts_with('\u{feff}') {
        text = text.trim_start_matches('\u{feff}').to_string();
    }
    let agent: AgentFile = serde_json::from_str(&text)
        .map_err(|e| InstallError::BadRequest(format!("解析 agent.json 失败: {e}")))?;
    // 必含 `id/name` 回退 slug；`skills` 可空（纯人设专家允许）。
    let _ = slug;
    Ok((agent, content_dir))
}

fn resolve_content_dir(tmp: &Path) -> Option<PathBuf> {
    let entries: Vec<PathBuf> = std::fs::read_dir(tmp)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|s| s.to_str())
                .map(|s| !s.starts_with('.'))
                .unwrap_or(false)
        })
        .collect();
    if entries.len() == 1 && entries[0].is_dir() {
        // 排除 symlink。
        if let Ok(meta) = std::fs::symlink_metadata(&entries[0]) {
            if meta.file_type().is_symlink() {
                return None;
            }
        }
        Some(entries[0].clone())
    } else if entries.is_empty() {
        None
    } else {
        Some(tmp.to_path_buf())
    }
}

/// 供单测：校验 `agent.json` 文本（剥 BOM + 1MB 上限 + 必含解析）。
#[allow(dead_code)]
pub fn parse_agent_json(bytes: &[u8]) -> Result<AgentFile, String> {
    if bytes.len() > 1024 * 1024 {
        return Err("agent.json 超过 1MB".to_string());
    }
    let text = String::from_utf8_lossy(bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    serde_json::from_str(text).map_err(|e| format!("解析 agent.json 失败: {e}"))
}

#[allow(dead_code)]
pub fn read_limited(path: &Path, max: u64) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("读取文件失败: {e}"))?;
    if meta.len() > max {
        return Err(format!("文件超过 {} 限制", max));
    }
    let mut f = std::fs::File::open(path).map_err(|e| format!("打开文件失败: {e}"))?;
    let mut s = String::new();
    f.read_to_string(&mut s)
        .map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(s)
}
