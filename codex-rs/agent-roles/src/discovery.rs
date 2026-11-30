use codex_file_system::ExecutorFileSystem;
use codex_utils_absolute_path::AbsolutePathBuf;
use codex_utils_path_uri::PathUri;
use std::io;
use std::io::ErrorKind;

/// Expert auto-discovery root: `<codex_home>/agents/<slug>/{agent.json|agent.toml, AGENTS.md}`.
/// Missing dir = empty (no error), symlink entries refused.
/// `codex_home` must come from resolved `Config.codex_home`, never env fallback.
pub(crate) fn codex_home_agents_dir(codex_home: &std::path::Path) -> std::path::PathBuf {
    codex_home.join("agents")
}

pub(crate) async fn collect_agent_role_files(
    fs: &dyn ExecutorFileSystem,
    dir: &AbsolutePathBuf,
) -> io::Result<Vec<AbsolutePathBuf>> {
    let mut files = Vec::new();
    let mut dirs = vec![dir.clone()];
    while let Some(dir) = dirs.pop() {
        let dir_uri = PathUri::from_abs_path(&dir);
        let entries = match fs.read_directory(&dir_uri, /*sandbox*/ None).await {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => continue,
            Err(err) => return Err(err),
        };

        for entry in entries {
            let path = dir.join(entry.file_name);
            if entry.is_directory {
                dirs.push(path);
                continue;
            }
            if entry.is_file
                && path
                    .as_path()
                    .extension()
                    .is_some_and(|extension| extension == "toml")
            {
                files.push(path);
            }
        }
    }

    files.sort();
    Ok(files)
}

#[derive(serde::Deserialize, Debug, Default)]
struct ExpertAgentJson {
    #[serde(default)]
    id: Option<serde_json::Value>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    expert_desc: Option<String>,
    #[serde(default)]
    skills: Vec<String>,
}

fn json_value_to_string(v: &serde_json::Value) -> Option<String> {
    match v {
        serde_json::Value::String(s) => {
            let t = s.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        }
        serde_json::Value::Number(n) => Some(n.to_string()),
        serde_json::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn validate_slug(slug: &str) -> bool {
    let t = slug.trim();
    !t.is_empty() && !t.contains("..") && !t.contains('/') && !t.contains('\\')
}

/// Scan `<codex_home>/agents/<slug>/{agent.json, AGENTS.md}` (std fs, missing dir = empty).
/// `agent.json{id,name,skills[]}` -> role; `AGENTS.md` path stored in `agents_md`.
/// Symlink dirs refused. Invalid entries skipped with warn (never error).
pub(crate) fn discover_expert_roles_from_codex_home(
    codex_home: &std::path::Path,
) -> Vec<(String, crate::AgentRoleConfig)> {
    let root = codex_home_agents_dir(codex_home);
    let Ok(entries) = std::fs::read_dir(&root) else {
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
        let Some(slug_os) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if slug_os.starts_with('.') || !validate_slug(slug_os) {
            continue;
        }
        let slug = slug_os.to_string();
        let agent_json = path.join("agent.json");
        let agent_toml = path.join("agent.toml");
        let agents_md = path.join("AGENTS.md");
        // Prefer agent.toml (native role file) if present; else agent.json.
        if agent_toml.is_file() {
            // Read via std fs, parse minimal fields (name/description) + keep config_file.
            // Full role-file validation happens in loader; here only register pointer.
            // To avoid double parse cost, store config_file + agents_md; description filled lazily as slug.
            out.push((
                slug.clone(),
                crate::AgentRoleConfig {
                    description: Some(slug.clone()),
                    config_file: Some(agent_toml),
                    nickname_candidates: None,
                    agents_md: if agents_md.is_file() { Some(agents_md) } else { None },
                    required_skills: None,
                    model: None,
                },
            ));
            continue;
        }
        let Ok(bytes) = std::fs::read(&agent_json) else {
            continue;
        };
        if bytes.len() > 1024 * 1024 {
            tracing::warn!("expert `{slug}` agent.json exceeds 1MB, skipped");
            continue;
        }
        let mut text = String::from_utf8_lossy(&bytes).to_string();
        if text.starts_with('\u{feff}') {
            text = text.trim_start_matches('\u{feff}').to_string();
        }
        let Ok(agent): Result<ExpertAgentJson, _> = serde_json::from_str(&text) else {
            tracing::warn!("expert `{slug}` agent.json invalid, skipped");
            continue;
        };
        let id = agent
            .id
            .as_ref()
            .and_then(json_value_to_string)
            .unwrap_or_else(|| slug.clone());
        let name = agent
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| id.clone());
        let desc = agent
            .description
            .filter(|s| !s.trim().is_empty())
            .or(agent.expert_desc)
            .unwrap_or_default();
        let skills: Vec<String> = agent
            .skills
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        out.push((
            slug.clone(),
            crate::AgentRoleConfig {
                description: Some(if desc.is_empty() { name.clone() } else { desc }),
                config_file: None,
                nickname_candidates: None,
                agents_md: if agents_md.is_file() { Some(agents_md) } else { None },
                required_skills: if skills.is_empty() { None } else { Some(skills) },
                model: None,
            },
        ));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}
