//! 专家技能匹配：`installed/disabled/not-installed` 三态（生产级）。
//! - `installed`：本地技能存在（目录名 / `origin.slug` / `SKILL.md name` 任一命中）且已启用。
//! - `disabled`：本地技能存在，但命中调用方传入的 `disabledSkills`。
//! - `not-installed`：没有匹配的本地技能。

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use super::types::{ExpertSkill, SkillMatchResult, SkillMatchStatus};

const SKILL_MD: &str = "SKILL.md";

/// 扫描工作区技能和 `$WQCODE_HOME/skills` 的可用标识集合。
/// 返回 `(dir_names, slugs, names)` 全小写归一，供 `match_skills` 命中。
fn scan_skill_keys(
    cwd: &Path,
    codex_home: &Path,
) -> (HashSet<String>, HashSet<String>, HashSet<String>) {
    let mut dirs = HashSet::new();
    let mut slugs = HashSet::new();
    let mut names = HashSet::new();
    let project_dot = crate::infra::config::project_dot_dir();
    for skills_dir in [
        cwd.join(".agents").join("skills"),
        cwd.join(project_dot).join("skills"),
        codex_home.join("skills"),
    ] {
        let Ok(entries) = fs::read_dir(&skills_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if !meta.is_dir() || meta.file_type().is_symlink() {
                continue;
            }
            let Some(dir_name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if dir_name.starts_with('.') {
                continue;
            }
            let Some(name) = read_skill_name(&path) else {
                continue;
            };
            dirs.insert(dir_name.to_ascii_lowercase());
            // `origin.slug` 优先，回退目录名。
            if let Some(slug) = read_origin_slug(&path) {
                if !slug.trim().is_empty() {
                    slugs.insert(slug.to_ascii_lowercase());
                }
            }
            names.insert(name.to_ascii_lowercase());
        }
    }
    (dirs, slugs, names)
}

fn read_origin_slug(skill_dir: &Path) -> Option<String> {
    let path = skill_dir.join(".market").join("origin.json");
    let bytes = fs::read(path).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    v.get("slug")
        .and_then(|s| s.as_str())
        .map(|s| s.to_string())
}

fn read_skill_name(skill_dir: &Path) -> Option<String> {
    let marker = skill_dir.join(SKILL_MD);
    if !marker.is_file() {
        return None;
    }
    let text = fs::read_to_string(marker).ok()?;
    parse_frontmatter_name(&text)
}

/// 最小 `SKILL.md` frontmatter 解析：取 `name:` 首个非空值。
fn parse_frontmatter_name(text: &str) -> Option<String> {
    let mut in_fm = false;
    let mut started = false;
    for line in text.lines() {
        let t = line.trim();
        if t == "---" {
            if !started {
                started = true;
                in_fm = true;
                continue;
            }
            if in_fm {
                break;
            }
        }
        if !in_fm {
            continue;
        }
        if let Some(rest) = t.strip_prefix("name:") {
            let v = rest
                .trim()
                .trim_matches('"')
                .trim_matches('\'')
                .trim()
                .to_string();
            if !v.is_empty() {
                return Some(v);
            }
        }
    }
    None
}

/// 对 `required_skills[]` 逐个判三态，已卸载的技能可能还留有禁用配置。
pub fn match_skills(
    cwd: &Path,
    codex_home: &Path,
    required: &[String],
    disabled: &std::collections::HashSet<String>,
) -> Vec<SkillMatchResult> {
    let (dirs, slugs, names) = scan_skill_keys(cwd, codex_home);
    required
        .iter()
        .map(|raw| {
            let slug = raw.trim().to_string();
            let key = slug.to_ascii_lowercase();
            let is_disabled = disabled.contains(&key);
            let installed = dirs.contains(&key) || slugs.contains(&key) || names.contains(&key);
            SkillMatchResult {
                skill: ExpertSkill {
                    slug: slug.clone(),
                    skill_name: slug.clone(),
                    description: String::new(),
                },
                status: if !installed {
                    SkillMatchStatus::NotInstalled
                } else if is_disabled {
                    SkillMatchStatus::Disabled
                } else {
                    SkillMatchStatus::Installed
                },
            }
        })
        .collect()
}

/// 归一化 `disabledSkills[]`：去空、转小写、去重（与 `match_skills` 同口径）。
pub fn normalize_disabled(raw: Option<Vec<String>>) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    for s in raw.unwrap_or_default() {
        let t = s.trim().to_ascii_lowercase();
        if !t.is_empty() {
            out.insert(t);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summon_matches_global_skill_and_detects_its_removal() -> std::io::Result<()> {
        let temp = tempfile::tempdir()?;
        let cwd = temp.path().join("workspace");
        let home = temp.path().join("home");
        let skill = home.join("skills").join("market-skill");
        fs::create_dir_all(&skill)?;
        fs::write(skill.join(SKILL_MD), "---\nname: internal-name\n---\n")?;

        let required = ["market-skill".to_string()];
        let disabled = HashSet::from(["market-skill".to_string()]);
        assert_eq!(
            match_skills(&cwd, &home, &required, &HashSet::new())[0].status,
            SkillMatchStatus::Installed
        );
        assert_eq!(
            match_skills(&cwd, &home, &required, &disabled)[0].status,
            SkillMatchStatus::Disabled
        );

        fs::remove_file(skill.join(SKILL_MD))?;
        assert_eq!(
            match_skills(&cwd, &home, &required, &disabled)[0].status,
            SkillMatchStatus::NotInstalled
        );
        Ok(())
    }
}
