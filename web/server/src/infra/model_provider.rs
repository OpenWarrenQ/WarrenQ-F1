//! 上游默认 model provider 解析（渠道 / 定时等 headless `thread/start` 共用）。
//!
//! 为什么需要：`channels`、`cron` 建 thread 时不传 `modelProvider`，上游会落到
//! `config.toml` 的默认 provider。若该默认是内建 OpenAI（`name=="OpenAI"` 且
//! `requires_openai_auth`），且宿主机 `auth.json` 里残留 ChatGPT tokens，就会进入
//! 第一方 workspace routing 探测（`GET {chatgpt_base_url}/wham/accounts/check`）。
//! 该探测硬超时 15s 且失败不降级，整轮 turn 直接失败：
//! `workspace routing discovery timed out`。
//!
//! 修法：headless 链路与网 UI 对齐，显式传 `modelProvider`（UI 走 `gildata/<slug>`）。
//! 取值优先级（全部失败则回退内置 `gildata`，不断默认不静默走 openai）：
//! 1. 显式调用方给的 provider（任务/绑定里配过）；
//! 2. `{CODEX_HOME}/config.toml` 顶层 `model_provider`；
//! 3. 都读不到 → `Some("gildata")`（内置直连 `wq/v1`，用文件 token 鉴权）。
//!
//! 注意：`modelProvider` 写错上游会直接报
//! `failed to load configuration: Model provider \`x\` not found`，所以只回退
//! 已在 `built_in_model_providers` 注册的 `gildata`，不猜其他值。

use std::path::Path;

/// `{CODEX_HOME}/config.toml` 顶层 `model_provider`（缺失/读失败一律 `None`）。
///
/// 只读不改：写穿仍由 `gateway::mcp_bridge` 等既有模块负责。
pub fn config_default_provider(codex_home: &Path) -> Option<String> {
    let path = codex_home.join("config.toml");
    let text = std::fs::read_to_string(&path).ok()?;
    let doc: toml_edit::DocumentMut = text.parse().ok()?;
    let value = doc.get("model_provider")?.as_str()?.trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

/// headless `thread/start` 要传的 `modelProvider`。
///
/// `explicit` 优先级最高（调用方/历史绑定里已经存了的 provider）；
/// 其次回退到 [`config_default_provider`]；都没有则回退内置 `gildata`。
pub fn resolve_thread_model_provider(codex_home: &Path, explicit: Option<&str>) -> Option<String> {
    explicit
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
        .or_else(|| config_default_provider(codex_home))
        .or_else(|| Some("gildata".to_string()))
}

/// Gildata 默认模型（与 `app-server/model_catalog.rs` 默认一致）。
pub const GILDATA_DEFAULT_MODEL: &str = "DeepSeek-V4.1-Flash";

/// 上游 `thread/resume` 报「线程已不存在」的特征串。
///
/// 触发场景：rollout 文件被清理 / 家目录迁移（`.codex` → `.wqcode`）/ 用户在 UI 里删了对话。
/// 命中即视为**陈旧绑定**：不能把 `-32600` 原样当「处理失败」回给 IM 用户或记成定时失败，
/// 应改走 `thread/start` 重建并把新 `threadId` 回写。
///
/// 只认这两条上游文案（`thread-store/src/local/read_thread.rs` 与
/// `app-server/.../thread_processor.rs` 的 `invalid_request`），不按 `-32600` 泛匹配——
/// 参数非法等其它 `-32600` 必须照旧上抛，不能被静默吞掉。
pub fn is_stale_thread_error(err: &str) -> bool {
    err.contains("no rollout found for thread id")
        || err.contains("ThreadNotFound")
        || err.contains("thread not found")
}

/// 陈旧线程的 provider 判定：`openai` 是唯一会打第一方的路径。
///
/// 命中后果有两个，且都不该复用：`api.openai.com` 401（宿主无 key）与
/// 第一方 workspace routing 15s 探测超时。历史线程若在 provider 断默认之前创建，
/// `model_provider` 就落在库里，`thread/resume` 会把它原样继承下来（`thread_processor.rs`
/// 用 `persisted_metadata.model_provider` 覆盖本次请求），所以 resume 成功也必须换新线程。
///
/// 只判 `openai`：自定义 provider（`deepseek`/`ai` 等）由用户显式配置，仍按原样保留。
pub fn is_stale_thread_provider(provider: &str) -> bool {
    provider.trim().eq_ignore_ascii_case("openai")
}

/// 解析后的模型引用：`provider` 给 `thread/start.modelProvider`，`model` 给 `model`。
///
/// 为什么成对返回：`turn/start` 只有 `model` 没有 `modelProvider`，provider 必须
/// 在 `thread/start` 时定死；两处各算一次极易漂移（历史 bug：`turn/start` 传了
/// 用户选的模型，`thread/start` 却用默认 provider，上游直接报 provider 不匹配）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelRef {
    pub provider: String,
    pub model: String,
}

fn is_openai_path_model(bare: &str) -> bool {
    let lower = bare.to_lowercase();
    lower.starts_with("gpt-")
        || lower.starts_with("gpt_")
        || lower.starts_with("openai.")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("codex-")
        || lower.contains("gpt")
}

/// headless `thread/start` / `turn/start` 要传的 `model`（仅取模型名）。
///
/// 历史兼容入口：内部委托 [`resolve_model_ref`]，provider 一律忽略。
/// 需要 provider+model 成对下发时直接用 [`resolve_model_ref`]。
pub fn resolve_thread_model(explicit: Option<&str>) -> String {
    resolve_model_ref(None, explicit).model
}

/// 成对解析 `(provider, model)`：headless `thread/start` 用这一份，避免两处漂移。
///
/// 取值口径（对齐网 UI Composer 的 picker，`<provider>/<slug>` 命名空间）：
/// 1. `explicit` 形如 `gildata/qwen3.8-flash` 或自定义 `deepseek/deepseek-flash`
///    → 原样拆成 provider + model（信任 picker，不再按内置白名单擅自替换）；
/// 2. `explicit` 是裸 slug（无 `/`）→ provider 取 `config.toml` 顶层
///    `model_provider`，缺失回退 `gildata`；
/// 3. `explicit` 为空/空白 → 默认 provider（同上）+ [`GILDATA_DEFAULT_MODEL`]；
/// 4. 兜底安全阀：provider 解析结果为 `gildata` 且模型形如 openai 路径
///    （`gpt-*`/`o1`/`o3`/`codex-*`）→ 换回默认模型，避免上游 `10012`。
pub fn resolve_model_ref(codex_home: Option<&Path>, explicit: Option<&str>) -> ModelRef {
    let default_provider = codex_home
        .and_then(config_default_provider)
        .unwrap_or_else(|| "gildata".to_string());
    let raw = explicit.map(str::trim).filter(|v| !v.is_empty());
    let Some(raw) = raw else {
        return ModelRef {
            provider: default_provider,
            model: GILDATA_DEFAULT_MODEL.to_string(),
        };
    };
    // `<provider>/<model>`：命名空间形式，provider 以调用方为准。
    if let Some((provider, model)) = raw.split_once('/') {
        let provider = provider.trim();
        let model = model.trim();
        if !provider.is_empty() && !model.is_empty() {
            let model = if provider == "gildata" && is_openai_path_model(model) {
                GILDATA_DEFAULT_MODEL.to_string()
            } else {
                model.to_string()
            };
            return ModelRef {
                provider: provider.to_string(),
                model,
            };
        }
    }
    // 裸 slug：provider 走 config 默认。
    let model = if default_provider == "gildata" && is_openai_path_model(raw) {
        GILDATA_DEFAULT_MODEL.to_string()
    } else {
        raw.to_string()
    };
    ModelRef {
        provider: default_provider,
        model,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home_with_config(content: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("config.toml"), content).expect("write config");
        dir
    }

    #[test]
    fn explicit_wins_over_config() {
        let home = home_with_config("model_provider = \"from-config\"\n");
        assert_eq!(
            resolve_thread_model_provider(home.path(), Some("explicit")),
            Some("explicit".to_string())
        );
    }

    #[test]
    fn falls_back_to_config_value() {
        let home = home_with_config("model_provider = \"from-config\"\n");
        assert_eq!(
            resolve_thread_model_provider(home.path(), None),
            Some("from-config".to_string())
        );
    }

    #[test]
    fn blank_explicit_falls_back_to_config() {
        let home = home_with_config("model_provider = \"from-config\"\n");
        assert_eq!(
            resolve_thread_model_provider(home.path(), Some("   ")),
            Some("from-config".to_string())
        );
    }

    #[test]
    fn missing_config_yields_gildata() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert_eq!(
            resolve_thread_model_provider(dir.path(), None),
            Some("gildata".to_string())
        );
    }

    #[test]
    fn config_without_provider_key_yields_gildata() {
        let home = home_with_config("model = \"glm-5.3-flash\"\n");
        assert_eq!(
            resolve_thread_model_provider(home.path(), None),
            Some("gildata".to_string())
        );
    }

    #[test]
    fn malformed_config_yields_gildata() {
        let home = home_with_config("model_provider = [unterminated\n");
        assert_eq!(
            resolve_thread_model_provider(home.path(), None),
            Some("gildata".to_string())
        );
    }

    #[test]
    fn model_none_yields_gildata_default() {
        assert_eq!(
            resolve_thread_model(None),
            "DeepSeek-V4.1-Flash".to_string()
        );
    }

    #[test]
    fn model_gpt_yields_gildata_default() {
        assert_eq!(
            resolve_thread_model(Some("gpt-6.1-sol")),
            "DeepSeek-V4.1-Flash".to_string()
        );
        assert_eq!(
            resolve_thread_model(Some("gildata/gpt-6.1-sol")),
            "DeepSeek-V4.1-Flash".to_string()
        );
    }

    #[test]
    fn model_gildata_slug_passthrough() {
        assert_eq!(
            resolve_thread_model(Some("DeepSeek-V4.1-Flash")),
            "DeepSeek-V4.1-Flash".to_string()
        );
        assert_eq!(
            resolve_thread_model(Some("gildata/DeepSeek-V4.1-Flash")),
            "DeepSeek-V4.1-Flash".to_string()
        );
    }

    #[test]
    fn model_ref_none_yields_default_pair() {
        assert_eq!(
            resolve_model_ref(None, None),
            ModelRef {
                provider: "gildata".to_string(),
                model: "DeepSeek-V4.1-Flash".to_string(),
            }
        );
    }

    #[test]
    fn model_ref_namespaced_passthrough_for_custom_provider() {
        // 自定义 provider 的模型必须原样透传（历史 bug：被白名单静默换成 gildata 默认）。
        assert_eq!(
            resolve_model_ref(None, Some("deepseek/deepseek-flash")),
            ModelRef {
                provider: "deepseek".to_string(),
                model: "deepseek-flash".to_string(),
            }
        );
        assert_eq!(
            resolve_model_ref(None, Some("gildata/qwen3.8-flash")),
            ModelRef {
                provider: "gildata".to_string(),
                model: "qwen3.8-flash".to_string(),
            }
        );
    }

    #[test]
    fn model_ref_bare_slug_uses_config_provider() {
        let home = home_with_config("model_provider = \"ai\"\n");
        assert_eq!(
            resolve_model_ref(Some(home.path()), Some("deepseek-v4.1-flash")),
            ModelRef {
                provider: "ai".to_string(),
                model: "deepseek-v4.1-flash".to_string(),
            }
        );
    }

    #[test]
    fn model_ref_openai_name_under_gildata_falls_back() {
        assert_eq!(
            resolve_model_ref(None, Some("gildata/gpt-6.1-sol")),
            ModelRef {
                provider: "gildata".to_string(),
                model: "DeepSeek-V4.1-Flash".to_string(),
            }
        );
        assert_eq!(
            resolve_model_ref(None, Some("gpt-6.1-sol")),
            ModelRef {
                provider: "gildata".to_string(),
                model: "DeepSeek-V4.1-Flash".to_string(),
            }
        );
    }

    #[test]
    fn model_ref_blank_explicit_uses_default() {
        let home = home_with_config("model_provider = \"ai\"\n");
        assert_eq!(
            resolve_model_ref(Some(home.path()), Some("   ")),
            ModelRef {
                provider: "ai".to_string(),
                model: "DeepSeek-V4.1-Flash".to_string(),
            }
        );
    }

    #[test]
    fn stale_thread_error_matches_upstream_messages() {
        assert!(is_stale_thread_error(
            "rpc thread/resume error: {\"code\":-32600,\"message\":\"no rollout found for thread id 01a1f26b-7e74-7732-8d5b-e50d313abbe4\"}"
        ));
        assert!(is_stale_thread_error("ThreadNotFound(01a1f26b)"));
        assert!(is_stale_thread_error("thread not found: abc"));
    }

    #[test]
    fn stale_thread_error_ignores_other_failures() {
        // 真故障必须继续上抛，不能被陈旧判定吞成「静默重建」。
        assert!(!is_stale_thread_error("rpc timeout: thread/resume"));
        assert!(!is_stale_thread_error(
            "rpc thread/resume error: {\"code\":-32602,\"message\":\"invalid params\"}"
        ));
        assert!(!is_stale_thread_error(
            "upstream closed during thread/resume"
        ));
    }

    #[test]
    fn stale_thread_provider_only_openai() {
        assert!(is_stale_thread_provider("openai"));
        assert!(is_stale_thread_provider(" OpenAI "));
        // 用户显式配置的自定义 provider 不动。
        assert!(!is_stale_thread_provider("gildata"));
        assert!(!is_stale_thread_provider("deepseek"));
        assert!(!is_stale_thread_provider("ai"));
        assert!(!is_stale_thread_provider("openai-custom"));
    }
}
