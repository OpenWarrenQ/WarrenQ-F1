//! 外壳启动配置：全部来自环境变量（与 `prod-start.bat` / `web/launcher` 同名，便于复用习惯）。
//!
//! | 变量 | 默认 | 说明 |
//! |---|---|---|
//! | `PORT` / `WEB_PORT` | 21956 | web-server 监听端口（也是窗口加载的端口）；启动前会被 `sidecar::assign_ports` 做占用预检，被占则动态换端口并回写实际值 |
//! | `CODEX_APP_SERVER_WS` | ws://127.0.0.1:18705 | 上游 app-server 地址（本机 host 时同样先做占用预检、被占则换端口） |
//! | `GILDATA_BASE_URL` | test (default; prod when WQ_PROD_BUILD=1) | 登录/技能/专家/terminalWQ 基址（含 /cloudtest） |
//! | `GILDATA_FRONT_BASE_URL` | test origin (default; prod when WQ_PROD_BUILD=1) | 图片/日历等只用 origin 的族 |
//! | `GILDATA_AI_BASE_URL` | test AI (default; prod when WQ_PROD_BUILD=1) | 模型 responses 基址（已含服务前缀，直接拼 `/responses`） |
//! | `GILDATA_COMP_AGENT_BASE_URL` | test AI (default; prod when WQ_PROD_BUILD=1) | JY comp-agent 基址（已含 `.../comp-agent`） |
//! | `GILDATA_AI_AUTH_STYLE` | raw (always default; explicit override allowed) | AI 网关鉴权头风格（`raw` 裸 token 全系缺省 / `bearer` 仅覆写通用网关时用） |
//! | `GILDATA_LOGIN_ENV` | test (default; production when WQ_PROD_BUILD=1) | 终端登录网关 test/production（与 BASE 成对，防跨对 401） |
//! | `AI_DATA_AGENT_NO_KILL` | 未设 | `1` 时跳过启动前的残留进程清理 |
//! | `AI_DATA_AGENT_NO_SIDECAR` | 未设 | `1` 时不 spawn/kill sidecar，只做窗口 + 健康检查后 navigate（后端由外部常驻进程提供） |

const DEFAULT_PORT: u16 = 21956;
const DEFAULT_UPSTREAM_WS: &str = "ws://127.0.0.1:18705";
// default test; prod when compiled with WQ_PROD_BUILD=1 (set by web-build-tauri-prod.bat).
// runtime GILDATA_* env still overrides when present.
const DEFAULT_GILDATA_BASE_TEST: &str = "https://warrenqf1test.gildata.com:8082/cloudtest";
const DEFAULT_GILDATA_FRONT_TEST: &str = "https://warrenqf1test.gildata.com:8082";
const DEFAULT_GILDATA_AI_TEST: &str = "http://apigwtest.gildata.com:30088/aidata-assistant-srv";
const DEFAULT_GILDATA_COMP_AGENT_TEST: &str =
    "http://apigwtest.gildata.com:30088/aidata-assistant-srv/comp-agent";
const DEFAULT_GILDATA_BASE_PROD: &str = "https://pure.warrenq.com/cloudtest";
const DEFAULT_GILDATA_FRONT_PROD: &str = "https://ufe.gildata.com";
const DEFAULT_GILDATA_AI_PROD: &str = "https://api.gildata.com/aidata-assistant-srv";
const DEFAULT_GILDATA_COMP_AGENT_PROD: &str =
    "https://api.gildata.com/aidata-assistant-srv/comp-agent";

fn is_prod_build() -> bool {
    option_env!("WQ_PROD_BUILD").is_some()
}

fn default_gildata_base() -> &'static str {
    if is_prod_build() {
        DEFAULT_GILDATA_BASE_PROD
    } else {
        DEFAULT_GILDATA_BASE_TEST
    }
}

fn default_gildata_front() -> &'static str {
    if is_prod_build() {
        DEFAULT_GILDATA_FRONT_PROD
    } else {
        DEFAULT_GILDATA_FRONT_TEST
    }
}

fn default_gildata_ai() -> &'static str {
    if is_prod_build() {
        DEFAULT_GILDATA_AI_PROD
    } else {
        DEFAULT_GILDATA_AI_TEST
    }
}

fn default_gildata_comp_agent() -> &'static str {
    if is_prod_build() {
        DEFAULT_GILDATA_COMP_AGENT_PROD
    } else {
        DEFAULT_GILDATA_COMP_AGENT_TEST
    }
}

fn default_gildata_ai_auth_style() -> &'static str {
    // AI 网关 `aidata-assistant-srv` 全系（测试 apigwtest + 生产 api.gildata）只认裸 token，
    // 与 JY comp-agent 去 Bearer 口径一致；生产不再缺省 bearer。
    "raw"
}

fn default_gildata_login_env() -> &'static str {
    if is_prod_build() {
        "production"
    } else {
        "test"
    }
}

/// 未显式配 `GILDATA_LOGIN_ENV` 时按 BASE 猜：显式配了生产 BASE 就跟生产登录网关。
fn login_env_for_base(base: &str) -> &'static str {
    if base.contains("pure.warrenq.com") || base.contains("api.gildata.com") {
        "production"
    } else {
        default_gildata_login_env()
    }
}

#[derive(Clone, Debug)]
pub struct ShellConfig {
    pub port: u16,
    pub upstream_ws: String,
    pub gildata_base: String,
    pub gildata_front: String,
    /// AI 网关基址（模型 responses；已含服务前缀，直接拼 `/responses`）。
    pub gildata_ai: String,
    /// JY comp-agent 基址（已含 `.../comp-agent` 后缀）。
    pub gildata_comp_agent: String,
    /// AI 网关鉴权头风格（`raw` / `bearer`）。
    pub gildata_ai_auth_style: String,
    /// 终端登录网关 test/production（`GILDATA_LOGIN_ENV`，与 BASE 成对）。
    pub gildata_login_env: String,
    /// 启动前是否 `taskkill` 上一轮残留（与 `prod-start.bat` 行为一致）。
    pub no_kill: bool,
    /// 为 true 时不 spawn/kill sidecar：后端由外部常驻进程（如 `web-dev-tauri.bat` 的双弹窗）提供。
    pub no_sidecar: bool,
    /// 统一 IO 日志开关（`CODEX_IO_LOG`，缺省 true，落盘 `log/io-requests.log`）。
    pub io_log_enabled: bool,
}

impl ShellConfig {
    pub fn from_env() -> Self {
        let gildata_base =
            non_empty("GILDATA_BASE_URL").unwrap_or_else(|| default_gildata_base().to_string());
        let gildata_login_env = non_empty("GILDATA_LOGIN_ENV")
            .unwrap_or_else(|| login_env_for_base(&gildata_base).to_string());
        Self {
            port: env_port().unwrap_or(DEFAULT_PORT),
            upstream_ws: non_empty("CODEX_APP_SERVER_WS")
                .unwrap_or_else(|| DEFAULT_UPSTREAM_WS.to_string()),
            gildata_base,
            gildata_front: non_empty("GILDATA_FRONT_BASE_URL")
                .unwrap_or_else(|| default_gildata_front().to_string()),
            gildata_ai: non_empty("GILDATA_AI_BASE_URL")
                .unwrap_or_else(|| default_gildata_ai().to_string()),
            gildata_comp_agent: non_empty("GILDATA_COMP_AGENT_BASE_URL")
                .unwrap_or_else(|| default_gildata_comp_agent().to_string()),
            gildata_ai_auth_style: non_empty("GILDATA_AI_AUTH_STYLE")
                .unwrap_or_else(|| default_gildata_ai_auth_style().to_string()),
            gildata_login_env,
            no_kill: flag_set("AI_DATA_AGENT_NO_KILL"),
            no_sidecar: flag_set("AI_DATA_AGENT_NO_SIDECAR"),
            io_log_enabled: io_log_enabled_from_env(),
        }
    }
}

fn non_empty(key: &str) -> Option<String> {
    let v = std::env::var(key).ok()?;
    let trimmed = v.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn io_log_enabled_from_env() -> bool {
    match std::env::var("CODEX_IO_LOG") {
        Err(_) => true,
        Ok(v) => {
            let t = v.trim().to_ascii_lowercase();
            if t.is_empty() {
                return true;
            }
            !matches!(
                t.as_str(),
                "0" | "false" | "no" | "off" | "n" | "disable" | "disabled"
            )
        }
    }
}

fn flag_set(key: &str) -> bool {
    match std::env::var(key) {
        Ok(v) => {
            let v = v.trim();
            v == "1" || v.eq_ignore_ascii_case("true")
        }
        Err(_) => false,
    }
}

fn env_port() -> Option<u16> {
    for key in ["PORT", "WEB_PORT"] {
        let Some(raw) = non_empty(key) else { continue };
        let Ok(parsed) = raw.parse::<u16>() else {
            log::warn!("ignore invalid {key}={raw}");
            continue;
        };
        if parsed != 0 {
            return Some(parsed);
        }
    }
    None
}
