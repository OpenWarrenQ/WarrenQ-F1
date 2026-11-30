//! 项目级点目录名单一来源：`$WQCODE_DOT_DIR`，缺省 `.wqcode`。
//!
//! 改名只改环境变量即可：
//! - `codex-rs` 侧：`loader` 项目层发现 + worktree hooks 目录
//! - `web/server` 侧：`infra::config::project_dot_dir()` 同名同口径（双写，见注释）
//! - 前端 `root` 已放宽为 `string`，透传后端回的 `id`，无需再改。

/// 缺省项目点目录。
pub const DEFAULT_PROJECT_DOT_DIR: &str = ".wqcode";
/// 覆盖项目点目录的环境变量名。
pub const PROJECT_DOT_DIR_ENV: &str = "WQCODE_DOT_DIR";

fn is_valid_dot_dir(raw: &str) -> bool {
    if raw.len() < 2 || !raw.starts_with('.') {
        return false;
    }
    if raw == "." || raw == ".." {
        return false;
    }
    for ch in raw.chars() {
        if ch == '/' || ch == '\\' || ch == ':' || ch.is_control() {
            return false;
        }
    }
    true
}

/// 读取 `$WQCODE_DOT_DIR`，非法/缺省回退 `.wqcode`。
pub fn project_dot_dir_name() -> String {
    normalize_dot_dir(
        std::env::var(PROJECT_DOT_DIR_ENV)
            .ok()
            .map(|v| v.trim().to_string()),
    )
}

fn normalize_dot_dir(raw: Option<String>) -> String {
    raw.map(|v| v.trim().to_string())
        .filter(|v| is_valid_dot_dir(v))
        .unwrap_or_else(|| DEFAULT_PROJECT_DOT_DIR.to_string())
}

/// `root` 参数/回参用的去点 id（如 `.wqcode` -> `wqcode`）。
pub fn project_dot_dir_id() -> String {
    normalize_dot_id(&project_dot_dir_name())
}

fn normalize_dot_id(dot_dir: &str) -> String {
    dot_dir
        .strip_prefix('.')
        .unwrap_or(DEFAULT_PROJECT_DOT_DIR)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_dot_dir_values() {
        assert_eq!(normalize_dot_dir(None), ".wqcode");
        assert_eq!(normalize_dot_dir(Some("".to_string())), ".wqcode");
        assert_eq!(normalize_dot_dir(Some("wqcode".to_string())), ".wqcode");
        assert_eq!(
            normalize_dot_dir(Some("  .mycode  ".to_string())),
            ".mycode"
        );
        assert_eq!(normalize_dot_dir(Some(".a/b".to_string())), ".wqcode");
        assert_eq!(normalize_dot_dir(Some(".".to_string())), ".wqcode");
        assert_eq!(normalize_dot_id(".mycode"), "mycode");
        assert_eq!(normalize_dot_id(".wqcode"), "wqcode");
    }

    #[test]
    fn defaults_to_wqcode_without_env() {
        // SAFETY: 单线程单测内串行清 env；与其它并行单测无共享 env 依赖。
        unsafe { std::env::remove_var(PROJECT_DOT_DIR_ENV) };
        assert_eq!(project_dot_dir_name(), ".wqcode");
        assert_eq!(project_dot_dir_id(), "wqcode");
    }
}
