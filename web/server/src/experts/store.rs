//! 专家本地源存储：目录源 + 注册表 + 近期表（生产级）。
//! - 目录源 `CODEX_EXPERTS_DIR`（默认 `web-experts/`）：`<slug>/{agent.json,AGENTS.md}`，
//!   `agent.json{id,name,skills[]}` 注册源，`AGENTS.md` 注入源（首轮注入用）。
//! - 注册表 `web-experts.json`：`{slug -> {id,name,enabled,version,source}}`，原子写，缺失默认启用。
//! - 近期表 `web-experts-recent.json`：对标源 `mark-expert.json`，`useTime` 降序 ≤5，原子写。

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};

use tokio::sync::RwLock;

use crate::infra::config::read_seeded_json;

use super::types::{AgentFile, ExpertCategory, ExpertInfo, ExpertRegistryEntry, LocalExpertRecord};

const MAX_RECENT_EXPERTS: usize = 5;

/// 专家本地存储：目录扫描无缓存（MVP 数据量小）；注册表 + 近期表常驻内存 + 原子落盘。
pub struct ExpertStore {
    experts_dir: PathBuf,
    recent_file: PathBuf,
    registry_file: PathBuf,
    recent: RwLock<Vec<LocalExpertRecord>>,
    registry: RwLock<HashMap<String, ExpertRegistryEntry>>,
}

impl ExpertStore {
    pub fn new(
        experts_dir: PathBuf,
        recent_file: PathBuf,
        registry_file: PathBuf,
        registry_seed_file: Option<&Path>,
    ) -> Self {
        let initial = load_recent(&recent_file);
        let reg = load_registry(&registry_file, registry_seed_file);
        tracing::info!(
            "loaded {} recent experts from {} (dir={} registry={} entries={})",
            initial.len(),
            recent_file.display(),
            experts_dir.display(),
            registry_file.display(),
            reg.len()
        );
        Self {
            experts_dir,
            recent_file,
            registry_file,
            recent: RwLock::new(initial),
            registry: RwLock::new(reg),
        }
    }

    /// 兼容旧双参构造（注册表与近期同目录 `web-experts.json`）。
    #[allow(dead_code)]
    pub fn new_with_default_registry(experts_dir: PathBuf, recent_file: PathBuf) -> Self {
        let registry_file = recent_file
            .parent()
            .map(|p| p.join("web-experts.json"))
            .unwrap_or_else(|| PathBuf::from("web-experts.json"));
        Self::new(experts_dir, recent_file, registry_file, None)
    }

    pub fn experts_dir(&self) -> &Path {
        &self.experts_dir
    }

    /// 列出本地全部专家（扫目录；缺目录=空列表，不抛错；不过滤 `enabled`，智库页需看全量）。
    pub fn list_local(&self) -> Vec<ExpertInfo> {
        scan_experts_dir(&self.experts_dir)
    }

    /// 列出本地已安装且启用专家（输入框下拉/`installedOnly` 用；注册表缺失默认启用）。
    pub async fn list_enabled_local(&self) -> Vec<ExpertInfo> {
        let locals = scan_experts_dir(&self.experts_dir);
        let reg = self.registry.read().await;
        locals
            .into_iter()
            .filter(|e| reg.get(&e.expert_slug).map(|r| r.enabled).unwrap_or(true))
            .collect()
    }

    /// 按 `id/slug` 取单个专家。
    pub fn get_local(&self, id_or_slug: &str) -> Option<ExpertInfo> {
        let key = id_or_slug.trim();
        if key.is_empty() {
            return None;
        }
        self.list_local()
            .into_iter()
            .find(|e| e.id == key || e.expert_slug == key)
    }

    /// 读指定专家的 `AGENTS.md` 全文（首轮注入用；缺失返回空串）。
    pub fn read_agents_md(&self, slug: &str) -> String {
        let slug = match validate_slug(slug) {
            Ok(s) => s,
            Err(_) => return String::new(),
        };
        let path = self.experts_dir.join(&slug).join("AGENTS.md");
        std::fs::read_to_string(path).unwrap_or_default()
    }

    /// 本地分类：`typeName` 优先回退 `id`；去重按 `id`。
    pub fn list_categories(&self) -> Vec<ExpertCategory> {
        let mut map: HashMap<String, String> = HashMap::new();
        for e in self.list_local() {
            let id = e.expert_type_id.trim().to_string();
            if id.is_empty() {
                continue;
            }
            // 本地 `ExpertInfo` 暂无 typeName 字段，`type_name` 即 `id`；远端合并时覆盖。
            map.entry(id.clone()).or_insert_with(|| id.clone());
        }
        let mut out: Vec<ExpertCategory> = map
            .into_iter()
            .map(|(id, type_name)| ExpertCategory { id, type_name })
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    /// 专家是否启用（注册表缺失默认启用，生产级可恢复）。
    pub async fn is_enabled(&self, slug: &str) -> bool {
        let reg = self.registry.read().await;
        reg.get(slug).map(|e| e.enabled).unwrap_or(true)
    }

    /// 召唤可以修复技能卸载触发的停用，显式停用仍须通过启用开关解除。
    pub async fn prepare_summon(&self, slug: &str, needs_skills: bool) -> Result<bool, String> {
        let mut registry = self.registry.write().await;
        let Some(entry) = registry.get(slug).filter(|entry| !entry.enabled) else {
            return Ok(true);
        };
        // 旧注册表没有停用原因。只有当前存在技能缺口时才将其纳入补装流程。
        if !entry.disabled_by_skill.unwrap_or(needs_skills) {
            return Ok(false);
        }
        if entry.disabled_by_skill == Some(true) && needs_skills {
            return Ok(true);
        }
        let mut entry = entry.clone();
        entry.enabled = !needs_skills;
        entry.disabled_by_skill = Some(needs_skills);
        entry.updated_at = now_millis();
        let mut snapshot = registry.clone();
        snapshot.insert(slug.to_string(), entry);
        save_registry_atomic(&self.registry_file, &snapshot)?;
        *registry = snapshot;
        Ok(true)
    }

    /// 设置专家启用开关（原子写 + `.bak`）。
    pub async fn set_enabled(
        &self,
        slug: &str,
        enabled: bool,
    ) -> Result<ExpertRegistryEntry, String> {
        let slug = validate_slug(slug)?;
        let now = now_millis();
        let mut reg = self.registry.write().await;
        let entry = reg
            .entry(slug.clone())
            .or_insert_with(|| ExpertRegistryEntry {
                slug: slug.clone(),
                id: slug.clone(),
                name: slug.clone(),
                enabled: true,
                disabled_by_skill: Some(false),
                version: String::new(),
                source: "local".to_string(),
                installed_at: now,
                updated_at: now,
            });
        entry.enabled = enabled;
        entry.disabled_by_skill = Some(false);
        entry.updated_at = now;
        if entry.id.trim().is_empty() {
            entry.id = slug.clone();
        }
        if entry.slug.trim().is_empty() {
            entry.slug = slug.clone();
        }
        let updated = entry.clone();
        let _ = backup_file(&self.registry_file, "expert-enable");
        save_registry_atomic(&self.registry_file, &reg)?;
        Ok(updated)
    }

    /// 注册/更新专家条目（安装成功后调用，原子写）。
    pub async fn register(
        &self,
        slug: &str,
        id: &str,
        name: &str,
        version: &str,
        source: &str,
    ) -> Result<ExpertRegistryEntry, String> {
        let slug = validate_slug(slug)?;
        let now = now_millis();
        let mut reg = self.registry.write().await;
        let entry = reg
            .entry(slug.clone())
            .or_insert_with(|| ExpertRegistryEntry {
                slug: slug.clone(),
                id: id.to_string(),
                name: name.to_string(),
                enabled: true,
                disabled_by_skill: Some(false),
                version: version.to_string(),
                source: source.to_string(),
                installed_at: now,
                updated_at: now,
            });
        if !id.trim().is_empty() {
            entry.id = id.to_string();
        }
        if !name.trim().is_empty() {
            entry.name = name.to_string();
        }
        if !version.trim().is_empty() {
            entry.version = version.to_string();
        }
        if !source.trim().is_empty() {
            entry.source = source.to_string();
        }
        entry.updated_at = now;
        if entry.installed_at == 0 {
            entry.installed_at = now;
        }
        let updated = entry.clone();
        let _ = backup_file(&self.registry_file, "agent-install");
        save_registry_atomic(&self.registry_file, &reg)?;
        Ok(updated)
    }

    /// 卸载专家：删目录 + 删注册表（备份 `.bak.expert-uninstall`），返回是否命中。
    pub async fn unregister(&self, slug: &str) -> Result<bool, String> {
        let slug = validate_slug(slug)?;
        let target = self.experts_dir.join(&slug);
        let existed = target.exists();
        // 先备份注册表快照（可恢复）。
        {
            let reg = self.registry.read().await;
            let _ = backup_file(&self.registry_file, "expert-uninstall");
            let _ = reg;
        }
        if existed {
            // 防止符号链接逃逸：只删本级目录，且拒绝 symlink。
            let meta =
                std::fs::symlink_metadata(&target).map_err(|e| format!("读取专家目录失败: {e}"))?;
            if meta.file_type().is_symlink() {
                return Err("拒绝删除符号链接专家目录".to_string());
            }
            if !meta.is_dir() {
                return Err(format!("专家路径不是目录: {}", target.display()));
            }
            std::fs::remove_dir_all(&target).map_err(|e| format!("删除专家目录失败: {e}"))?;
        }
        let mut reg = self.registry.write().await;
        let removed = reg.remove(&slug).is_some();
        save_registry_atomic(&self.registry_file, &reg)?;
        Ok(existed || removed)
    }

    /// 级联：技能 `skill_key` 被卸载/禁用时，受影响专家改为禁用（可恢复，不删文件）。
    /// 返回受影响 `slug` 列表（小写去重排序）。
    pub async fn cascade_disable_by_skill(&self, skill_key: &str) -> Result<Vec<String>, String> {
        let key = skill_key.trim().to_ascii_lowercase();
        if key.is_empty() {
            return Err("skill key is required".to_string());
        }
        let locals = self.list_local();
        let mut affected: Vec<String> = Vec::new();
        for e in locals {
            let hit = e
                .required_skills
                .iter()
                .any(|s| s.trim().to_ascii_lowercase() == key);
            if hit {
                affected.push(e.expert_slug.clone());
            }
        }
        affected.sort();
        affected.dedup();
        if affected.is_empty() {
            return Ok(Vec::new());
        }
        let now = now_millis();
        let mut reg = self.registry.write().await;
        for slug in &affected {
            let entry = reg
                .entry(slug.clone())
                .or_insert_with(|| ExpertRegistryEntry {
                    slug: slug.clone(),
                    id: slug.clone(),
                    name: slug.clone(),
                    enabled: false,
                    disabled_by_skill: Some(true),
                    version: String::new(),
                    source: "local".to_string(),
                    installed_at: now,
                    updated_at: now,
                });
            if !entry.enabled && entry.disabled_by_skill == Some(false) {
                continue;
            }
            entry.enabled = false;
            entry.disabled_by_skill = Some(true);
            entry.updated_at = now;
        }
        let _ = backup_file(&self.registry_file, "cascade-disable");
        save_registry_atomic(&self.registry_file, &reg)?;
        tracing::warn!(
            "cascade disable {} experts by skill `{}`",
            affected.len(),
            key
        );
        Ok(affected)
    }

    /// 近期列表（内存序即 `useTime` 降序）。
    pub async fn list_recent(&self) -> Vec<LocalExpertRecord> {
        self.recent.read().await.clone()
    }

    /// 写近期：按 `id/name` 合并、不可变更新、`useTime` 降序截断 ≤5（原子写）。
    pub async fn mark_summoned(&self, record: LocalExpertRecord) -> Vec<LocalExpertRecord> {
        let mut list = self.recent.write().await;
        let id = record.id.trim().to_string();
        let name = record.name.trim().to_string();
        let mut next: Vec<LocalExpertRecord> = Vec::with_capacity(list.len() + 1);
        next.push(LocalExpertRecord {
            id: if id.is_empty() {
                record.slug.clone()
            } else {
                id
            },
            name,
            slug: record.slug.trim().to_string(),
            picture_url: record.picture_url,
            enabled: true,
            create_time: record.create_time,
            update_time: record.update_time,
            use_time: record.use_time,
        });
        for item in list.iter() {
            if item.id == next[0].id || (!item.name.is_empty() && item.name == next[0].name) {
                continue;
            }
            next.push(item.clone());
        }
        next.sort_by_key(|b| std::cmp::Reverse(b.use_time));
        next.truncate(MAX_RECENT_EXPERTS);
        // 按 `name` 去重留最新（已按 useTime 降序，保留首个）。
        let mut seen: HashMap<String, bool> = HashMap::new();
        let mut dedup: Vec<LocalExpertRecord> = Vec::with_capacity(next.len());
        for item in next {
            let key = if item.name.is_empty() {
                item.id.clone()
            } else {
                item.name.clone()
            };
            if seen.contains_key(&key) {
                continue;
            }
            seen.insert(key, true);
            dedup.push(item);
        }
        *list = dedup.clone();
        drop(list);
        if let Err(e) = save_json_atomic(&self.recent_file, &dedup) {
            tracing::warn!("save recent experts failed: {e}");
        }
        dedup
    }

    /// 注册表快照（供 `enable/list` 调试）。
    #[allow(dead_code)]
    pub async fn registry_snapshot(&self) -> HashMap<String, ExpertRegistryEntry> {
        self.registry.read().await.clone()
    }
}

/// `slug` 防遍历：拒 `..`、`/`、`\`、空串（对标源 `validateSlug`）。
pub fn validate_slug(raw: &str) -> Result<String, String> {
    let slug = raw.trim().to_string();
    if slug.is_empty() {
        return Err("expert slug is required".to_string());
    }
    if slug.contains("..") || slug.contains('/') || slug.contains('\\') {
        return Err(format!("invalid expert slug `{slug}`"));
    }
    Ok(slug)
}

/// 绝对路径展示（不 canonicalize，避免 Windows `\\?\` 前缀）：
/// 绝对即原样，相对拼 cwd。失败返回空串，前端回退旧标签。
fn absolute_display(path: &Path) -> String {
    if path.as_os_str().is_empty() {
        return String::new();
    }
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    };
    abs.to_string_lossy().to_string()
}

fn scan_experts_dir(dir: &Path) -> Vec<ExpertInfo> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_dir() || meta.file_type().is_symlink() {
            continue;
        }
        let Some(slug) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if slug.starts_with('.') {
            continue;
        }
        if validate_slug(slug).is_err() {
            continue;
        }
        if let Some(info) = read_expert_dir(&path, slug) {
            out.push(info);
        }
    }
    out.sort_by(|a, b| a.expert_name.cmp(&b.expert_name));
    out
}

fn read_expert_dir(dir: &Path, slug: &str) -> Option<ExpertInfo> {
    let agent_path = dir.join("agent.json");
    let bytes = std::fs::read(agent_path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    // 剥 BOM（对标源 `loadJson`）。
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let agent: AgentFile = serde_json::from_str(text).ok()?;
    let id = agent
        .id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| slug.to_string());
    let name = agent
        .name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| slug.to_string());
    let desc = agent
        .description
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| agent.expert_desc.clone())
        .unwrap_or_default();
    let type_id = agent.expert_type_id.clone().unwrap_or_default();
    let version = agent
        .version
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| agent.expert_version.clone())
        .unwrap_or_default();
    // 完整路径：相对目录拼 cwd 转绝对（不用 canonicalize，避免 Windows `\\?\` 前缀
    // 与前端/模型侧路径口径不一致；缺失目录仍返回空串由前端回退）。
    let install_path = absolute_display(dir);
    let agents_md_path = if install_path.is_empty() {
        String::new()
    } else {
        absolute_display(&dir.join("AGENTS.md"))
    };
    Some(ExpertInfo {
        id: id.clone(),
        expert_name: name,
        expert_desc: desc.clone(),
        expert_brief: desc,
        expert_picture_url: String::new(),
        expert_type_id: type_id,
        expert_slug: slug.to_string(),
        expert_version: version,
        tags: Vec::new(),
        prompts: Vec::new(),
        expert_field_list: Vec::new(),
        required_skills: agent.skills.clone(),
        install_path,
        agents_md_path,
    })
}

fn load_recent(path: &Path) -> Vec<LocalExpertRecord> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    let mut list: Vec<LocalExpertRecord> = serde_json::from_slice(&bytes).unwrap_or_default();
    // `id→string` 归一 + `slug` 缺省=`id` + 按 `name` 去重留最新 + `useTime` 降序。
    for item in &mut list {
        item.id = item.id.trim().to_string();
        if item.slug.trim().is_empty() {
            item.slug = item.id.clone();
        }
    }
    list.sort_by_key(|b| std::cmp::Reverse(b.use_time));
    let mut seen: HashMap<String, bool> = HashMap::new();
    let mut dedup = Vec::new();
    for item in list {
        if item.id.is_empty() && item.name.is_empty() {
            continue;
        }
        let key = if item.name.is_empty() {
            item.id.clone()
        } else {
            item.name.clone()
        };
        if seen.contains_key(&key) {
            continue;
        }
        seen.insert(key, true);
        dedup.push(item);
        if dedup.len() >= MAX_RECENT_EXPERTS {
            break;
        }
    }
    dedup
}

fn load_registry(path: &Path, seed_path: Option<&Path>) -> HashMap<String, ExpertRegistryEntry> {
    let Ok(bytes) = read_seeded_json(path, seed_path) else {
        return HashMap::new();
    };
    // 兼容两种形态：`{slug -> entry}` 或 `[{entry}]`。
    if let Ok(map) = serde_json::from_slice::<HashMap<String, ExpertRegistryEntry>>(&bytes) {
        return map;
    }
    if let Ok(list) = serde_json::from_slice::<Vec<ExpertRegistryEntry>>(&bytes) {
        let mut map = HashMap::new();
        for e in list {
            if !e.slug.trim().is_empty() {
                map.insert(e.slug.clone(), e);
            }
        }
        return map;
    }
    HashMap::new()
}

fn save_registry_atomic(
    path: &Path,
    map: &HashMap<String, ExpertRegistryEntry>,
) -> Result<(), String> {
    save_json_atomic(path, map)
}

/// 原子写 JSON：`tmp(uuid) + rename`，父目录自动建；失败返回错误串（调用方记 warn 或转 500）。
fn save_json_atomic<T: serde::Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("创建目录失败 {}: {e}", parent.display()))?;
    }
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("写临时文件失败: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("原子替换失败: {e}")
    })?;
    Ok(())
}

fn backup_file(path: &Path, tag: &str) -> Result<(), String> {
    let Ok(bytes) = std::fs::read(path) else {
        return Ok(());
    };
    let bak = path.with_extension(format!("bak.{tag}"));
    std::fs::write(&bak, &bytes).map_err(|e| format!("备份失败: {e}"))?;
    Ok(())
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 路径组件校验：防 `zip-slip` 同口径（`enclosed_name` 不可用时兜底）。
#[allow(dead_code)]
pub fn ensure_safe_component(raw: &str) -> bool {
    let p = Path::new(raw);
    for comp in p.components() {
        if !matches!(comp, Component::Normal(_)) {
            return false;
        }
    }
    !raw.trim().is_empty()
}

/// 供单测：归一化技能键（小写去空去重排序）。
#[allow(dead_code)]
pub fn normalize_skill_keys(raw: &[String]) -> Vec<String> {
    let mut set: HashSet<String> = HashSet::new();
    for s in raw {
        let t = s.trim().to_ascii_lowercase();
        if !t.is_empty() {
            set.insert(t);
        }
    }
    let mut out: Vec<String> = set.into_iter().collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn registry_seed_yields_to_saved_empty_state() -> Result<(), Box<dyn std::error::Error>> {
        let temp = tempfile::tempdir()?;
        let dir = temp.path();
        let registry = dir.join("web-experts.json");
        let seed = dir.join("web-experts.default.json");
        let seed_json = r#"{"seed":{"slug":"seed","enabled":false}}"#;
        std::fs::write(&seed, seed_json)?;

        let open_store = || {
            ExpertStore::new(
                dir.join("experts"),
                dir.join("recent.json"),
                registry.clone(),
                Some(&seed),
            )
        };
        assert!(!open_store().is_enabled("seed").await);
        assert!(!registry.exists());

        save_registry_atomic(&registry, &HashMap::new())?;
        assert!(open_store().registry_snapshot().await.is_empty());
        assert_eq!(std::fs::read_to_string(&seed)?, seed_json);
        Ok(())
    }

    #[tokio::test]
    async fn summon_repairs_skill_cascade_but_respects_manual_disable() -> Result<(), String> {
        let temp = tempfile::tempdir().map_err(|error| error.to_string())?;
        let dir = temp.path();
        let expert_dir = dir.join("experts").join("expert");
        std::fs::create_dir_all(&expert_dir).map_err(|error| error.to_string())?;
        std::fs::write(
            expert_dir.join("agent.json"),
            r#"{"skills":["market-skill"]}"#,
        )
        .map_err(|error| error.to_string())?;
        let store = ExpertStore::new(
            dir.join("experts"),
            dir.join("recent.json"),
            dir.join("registry.json"),
            None,
        );

        assert_eq!(
            store.cascade_disable_by_skill("market-skill").await?,
            ["expert"]
        );
        assert!(store.prepare_summon("expert", true).await?);
        assert!(!store.is_enabled("expert").await);
        assert!(store.prepare_summon("expert", false).await?);
        assert!(store.is_enabled("expert").await);

        store.set_enabled("expert", false).await?;
        store.cascade_disable_by_skill("market-skill").await?;
        assert!(!store.prepare_summon("expert", true).await?);
        assert!(!store.prepare_summon("expert", false).await?);
        Ok(())
    }

    #[test]
    fn recent_keeps_order_and_dedup() {
        let mk = |id: &str, name: &str, use_time: i64| LocalExpertRecord {
            id: id.to_string(),
            name: name.to_string(),
            slug: id.to_string(),
            picture_url: String::new(),
            enabled: true,
            create_time: 0,
            update_time: 0,
            use_time,
        };
        // 模拟 mark 逻辑：按 useTime 降序 + 按 name 去重。
        let mut list = vec![mk("a", "A", 1), mk("b", "B", 2), mk("a2", "A", 3)];
        list.sort_by_key(|b| std::cmp::Reverse(b.use_time));
        let mut seen = HashSet::new();
        let mut dedup = Vec::new();
        for item in list {
            let key = item.name.clone();
            if seen.contains(&key) {
                continue;
            }
            seen.insert(key);
            dedup.push(item);
        }
        assert_eq!(dedup.len(), 2);
        assert_eq!(dedup[0].use_time, 3);
    }

    #[test]
    fn slug_rejects_traversal() {
        assert!(validate_slug("../x").is_err());
        assert!(validate_slug("a/b").is_err());
        assert!(validate_slug("").is_err());
        assert!(validate_slug("ok-slug_1").is_ok());
    }
}
