//! JY 单工具执行器（对齐源 `api.registerTool` 1297-1452 行）。
//!
//! - 入参 `query` 必填（空 → 报错文本，与源一致）；
//! - `JY-FinancedataAPI` 可选 `api_name`（有值则 `selected_apis=[{api_name}]`，无值直传 query）；
//! - `JY-StockMultipleFactorFilter` / `JY-FundMultipleFactorFilter` 带 `top_k:-1`（源 734/742 行全量语义）；
//! - 头与源一致：`x-module-id=claw` / `x-agent-id=gildata-claw` / `x-session-id` /
//!   `x-question-id=run_id(turn_id)` / `X-Root-Question-Id=root??run` / `X-Custom-Mcp`（非 gildata 为 1） /
//!   comp-agent 加 `AuthType: WarrenQ`；body 追加 `agent_id/session_id/query_id(run级)`；
//! - 超时 `clampToolTimeout` 只缩小不放大（源 1020-1028 行，缺省 48h-5s 上界）；
//! - 欠费 100019 强制提示；非 2xx / 网络 / 超时一律 `RespondToModel`（模型可感知的失败文本，
//!   附命中 endpoint 与上游原文），绝不用 `Fatal` 把整轮 turn 打断。

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::PoisonError;

use codex_extension_api::ExtensionTurnItem;
use codex_extension_api::FunctionCallError;
use codex_extension_api::ToolCall;
use codex_extension_api::ToolExecutor;
use codex_extension_api::ToolName;
use codex_extension_api::ToolOutput;
use codex_extension_api::ToolSpec;
use codex_extension_items::ExtensionItem;
use codex_extension_items::jy_query::JyQueryItem;
use codex_tools::ResponsesApiTool;
use codex_tools::ToolExposure;
use codex_tools::parse_tool_input_schema;

use crate::auth::ResolvedAuth;
use crate::auth::authorization_for_path;
use crate::auth::resolve_auth;
use crate::config::JyConfig;
use crate::defs::JyToolDef;
use crate::defs::JyToolKind;
use crate::defs::WEB_SEARCH_DEFAULT_AGENT_NAME;
use crate::defs::WEB_SEARCH_DEFAULT_COUNT;
use crate::defs::WEB_SEARCH_DEFAULT_REQUEST_TYPE;
use crate::defs::WEB_SEARCH_DEFAULT_TOOL_TYPE;
use crate::defs::WEB_SEARCH_USER_KEY;
use crate::output::JyOutput;
use crate::output::insufficient_balance_text;
use crate::output::is_insufficient_balance_response;
use crate::output::render_financial_response;
use crate::output::render_websearch_response;

#[derive(Clone, Default)]
pub(crate) struct JyRunState {
    /// `turn_id -> root_turn_id`（源 `capturedRootQuestionId`，`on_tool_start` 捕获；缺失回退 turn 本身）。
    roots: Arc<Mutex<HashMap<String, String>>>,
}

impl JyRunState {
    pub(crate) fn record_root(&self, turn_id: &str, root_turn_id: Option<&str>) {
        if turn_id.is_empty() {
            return;
        }
        if let Some(root) = root_turn_id.map(str::trim).filter(|v| !v.is_empty()) {
            let mut map = self.roots.lock().unwrap_or_else(PoisonError::into_inner);
            map.insert(turn_id.to_string(), root.to_string());
        }
    }

    pub(crate) fn resolve_root(&self, turn_id: &str) -> String {
        let map = self.roots.lock().unwrap_or_else(PoisonError::into_inner);
        map.get(turn_id)
            .cloned()
            .unwrap_or_else(|| turn_id.to_string())
    }
}

#[derive(Clone)]
pub(crate) struct JyTool {
    def: &'static JyToolDef,
    config: Arc<JyConfig>,
    session_id: String,
    run_state: Arc<JyRunState>,
    /// 当前线程模型 provider（源 `capturedModelProvider`，`gildata` 为主通道，其余 `X-Custom-Mcp:1`）。
    model_provider_id: String,
    /// 严格校验证书的 client（生产默认）。
    http: reqwest::Client,
    /// 跳过证书校验的 client（test 网关域名不覆盖，按实际基址动态选用）。
    http_insecure: reqwest::Client,
}

impl JyTool {
    pub(crate) fn new(
        def: &'static JyToolDef,
        config: Arc<JyConfig>,
        session_id: String,
        run_state: Arc<JyRunState>,
        model_provider_id: String,
        http: reqwest::Client,
        http_insecure: reqwest::Client,
    ) -> Self {
        Self {
            def,
            config,
            session_id,
            run_state,
            model_provider_id,
            http,
            http_insecure,
        }
    }

    /// 是否自定义模型（源 `capturedModelProvider !== 'gildata'`，缺失按主通道 false）。
    fn is_custom_model(&self) -> bool {
        let v = self.model_provider_id.trim();
        !v.is_empty() && v != "gildata"
    }

    fn parameters_for_def(def: &JyToolDef) -> serde_json::Value {
        if def.name == "JY-FinancedataAPI" {
            serde_json::json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "query": { "type": "string", "description": "Natural language query." },
                    "api_name": { "type": "string", "description": "Optional API name to target a specific endpoint." }
                },
                "required": ["query"]
            })
        } else if matches!(def.kind, JyToolKind::WebSearch) {
            serde_json::json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "query": { "type": "string", "description": "Natural language query." },
                    "count": { "type": "number", "description": "Number of results to return (default: 5)." },
                    "tool_type": { "type": "string", "description": "Search tool type (default: \"aliyun\")." },
                    "agent_id": { "type": "string", "description": "Optional agent ID override." },
                    "agent_name": { "type": "string", "description": "Optional agent name override." },
                    "request_type": { "type": "string", "description": "Optional request type override." }
                },
                "required": ["query"]
            })
        } else {
            serde_json::json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "query": { "type": "string", "description": "Natural language query." }
                },
                "required": ["query"]
            })
        }
    }

    async fn handle_call(
        &self,
        call: ToolCall<'_>,
    ) -> Result<Box<dyn ToolOutput>, FunctionCallError> {
        let args_text = call
            .function_arguments()
            .map_err(|err| FunctionCallError::RespondToModel(err.to_string()))?;
        let args: serde_json::Value = if args_text.trim().is_empty() {
            serde_json::Value::Null
        } else {
            serde_json::from_str(args_text)
                .map_err(|err| FunctionCallError::RespondToModel(err.to_string()))?
        };
        let query = args
            .get("query")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let api_name = args
            .get("api_name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();

        // 先发 started 再校验：无 query/无 url/无 token 也能在前端看到 inProgress→failed 气泡。
        let url_opt = self.config.url_for_path(self.def.path);
        let emit_url = url_opt.clone().unwrap_or_else(|| self.def.path.to_string());
        let started_at = std::time::Instant::now();
        self.emit_started_item(&call, &query, &emit_url).await;

        if query.is_empty() {
            return Err(self
                .fail(
                    &call,
                    &query,
                    &emit_url,
                    started_at,
                    "missing query",
                    "query is required for this tool.",
                )
                .await);
        }
        let Some(ResolvedAuth {
            token,
            base_url: bridge_base,
            ..
        }) = resolve_auth(&self.http, &self.config).await
        else {
            let base_url = self.config.base_url.as_str();
            let comp_agent = self.config.comp_agent_base_url.as_str();
            let hint = format!(
                "log in again to sync server memory (POST /api/gildata/session), or set GILDATA_AUTH_TOKEN / JY_CLIENT_ID+JY_CLIENT_SECRET; check PORT/CODEX_WEB_SERVER_URL and GET /internal/gildata/token. base_url={base_url} comp_agent={comp_agent}",
            );
            return Err(self
                .fail(
                    &call,
                    &query,
                    &emit_url,
                    started_at,
                    "no auth token found",
                    &hint,
                )
                .await);
        };

        // 基址与 token 同源：桥接带回 web-server 的上游基址，env 未显式配置时采纳它，
        // 避免 app-server 侧没配 GILDATA_BASE_URL 就回退生产、拿 test token 打生产 401。
        let effective = self.config.with_bridge_base(bridge_base.as_deref());
        let Some(url) = effective.url_for_path(self.def.path) else {
            return Err(self
                .fail(
                    &call,
                    &query,
                    &emit_url,
                    started_at,
                    "no upstream base url",
                    "no upstream base url configured for this path (check GILDATA_BASE_URL / GILDATA_COMP_AGENT_BASE_URL).",
                )
                .await);
        };
        // 按实际生效基址选 client：test 网关证书域名不覆盖，必须跳过校验。
        let http = if effective.insecure_tls {
            &self.http_insecure
        } else {
            &self.http
        };

        let is_comp_agent = JyConfig::is_comp_agent_path(self.def.path);
        let authorization = authorization_for_path(&token, self.def.path);
        // run 级：同轮并发共用 `turn_id`（源 `capturedRunId`），`root??run`（源 `capturedRoot??capturedRun`）。
        let run_id = call.turn_id.clone();
        let root_id = self.run_state.resolve_root(&run_id);
        let custom_mcp = if self.is_custom_model() { "1" } else { "0" };
        let body = build_request_body(
            self.def,
            &query,
            &api_name,
            &self.session_id,
            &run_id,
            &args,
            self.config.default_tool_type.as_str(),
        );

        let mut request = http
            .post(url.clone())
            .header("Content-Type", "application/json")
            .header("Authorization", authorization.clone())
            .header("x-module-id", "claw")
            .header("x-agent-id", "gildata-claw")
            .header("x-session-id", self.session_id.clone())
            .header("x-question-id", run_id.clone())
            .header("X-Root-Question-Id", root_id.clone())
            .header("X-Custom-Mcp", custom_mcp)
            .timeout(effective.clamp_timeout());
        if is_comp_agent {
            request = request.header("AuthType", "WarrenQ");
        }

        // 统一 IO 日志（`log/io-requests-*.log`）：REQ 记录含完整 URL、请求头、请求体，
        // 与 web/model 三类请求同文件按时间交错。authorization 由 io-log 统一打码。
        let io_headers = [
            ("content-type", "application/json".to_string()),
            ("authorization", authorization.clone()),
            ("x-module-id", "claw".to_string()),
            ("x-agent-id", "gildata-claw".to_string()),
            ("x-session-id", self.session_id.clone()),
            ("x-question-id", run_id.clone()),
            ("x-root-question-id", root_id.clone()),
            ("x-custom-mcp", custom_mcp.to_string()),
            (
                "authtype",
                if is_comp_agent {
                    "WarrenQ".to_string()
                } else {
                    String::new()
                },
            ),
        ];
        let io_started = std::time::Instant::now();
        codex_utils_io_log::emit(
            codex_utils_io_log::IoLogRecord::new(
                codex_utils_io_log::Source::Jy,
                codex_utils_io_log::Phase::Req,
                "POST",
                url.as_str(),
            )
            .field("tool", self.def.name.to_string())
            .field("turn", run_id.clone())
            .field(
                "query",
                format!("\"{}\"", codex_utils_io_log::one_line(&query)),
            )
            .detail("url", url.as_str())
            .detail(
                "headers",
                codex_utils_io_log::redact_headers(
                    io_headers
                        .iter()
                        .map(|(name, value)| (*name, value.as_str())),
                ),
            )
            .detail("body", codex_utils_io_log::json_detail(&body)),
        );

        let send_result = request.json(&body).send().await;
        let response = match send_result {
            Ok(response) => response,
            Err(err) => {
                emit_jy_io(
                    self.def.name,
                    &run_id,
                    &query,
                    &url,
                    codex_utils_io_log::Phase::Fail,
                    None,
                    io_started.elapsed().as_millis(),
                    Some(&truncate_err(&err.to_string())),
                    None,
                );
                return Err(self
                    .fail(
                        &call,
                        &query,
                        &url,
                        started_at,
                        "request failed",
                        &truncate_err(&err.to_string()),
                    )
                    .await);
            }
        };
        let status = response.status();
        let raw = match response.text().await {
            Ok(raw) => raw,
            Err(err) => {
                emit_jy_io(
                    self.def.name,
                    &run_id,
                    &query,
                    &url,
                    codex_utils_io_log::Phase::Fail,
                    Some(status.as_u16()),
                    io_started.elapsed().as_millis(),
                    Some(&truncate_err(&err.to_string())),
                    None,
                );
                return Err(self
                    .fail(
                        &call,
                        &query,
                        &url,
                        started_at,
                        "response read failed",
                        &truncate_err(&err.to_string()),
                    )
                    .await);
            }
        };

        if is_insufficient_balance_response(&raw) {
            emit_jy_io(
                self.def.name,
                &run_id,
                &query,
                &url,
                codex_utils_io_log::Phase::Fail,
                Some(status.as_u16()),
                io_started.elapsed().as_millis(),
                Some("insufficient balance (100019)"),
                Some(&raw),
            );
            self.emit_completed_item(&call, &query, &url, started_at)
                .await;
            return Ok(Box::new(JyOutput::new(insufficient_balance_text(
                self.def.name,
            ))));
        }
        if !status.is_success() {
            let snippet: String = raw.chars().take(500).collect();
            let code = status.as_u16();
            // 401/403 多为 token 过期或 test token 打了生产网关，给模型可执行的重登指引。
            let detail = if code == 401 || code == 403 {
                format!(
                    "{snippet} | token invalid/expired or test token sent to prod gateway; re-login to sync server memory (POST /api/gildata/session); check GILDATA_BASE_URL vs login env"
                )
            } else {
                snippet
            };
            emit_jy_io(
                self.def.name,
                &run_id,
                &query,
                &url,
                codex_utils_io_log::Phase::Fail,
                Some(code),
                io_started.elapsed().as_millis(),
                Some(&detail),
                Some(&raw),
            );
            return Err(self
                .fail(
                    &call,
                    &query,
                    &url,
                    started_at,
                    &format!("HTTP {code}"),
                    &detail,
                )
                .await);
        }
        let parsed: serde_json::Value = match serde_json::from_str(&raw) {
            Ok(parsed) => parsed,
            Err(err) => {
                emit_jy_io(
                    self.def.name,
                    &run_id,
                    &query,
                    &url,
                    codex_utils_io_log::Phase::Fail,
                    Some(status.as_u16()),
                    io_started.elapsed().as_millis(),
                    Some(&format!("returned non-JSON response: {err}")),
                    Some(&raw),
                );
                return Err(self
                    .fail(
                        &call,
                        &query,
                        &url,
                        started_at,
                        "returned non-JSON response",
                        &truncate_err(&err.to_string()),
                    )
                    .await);
            }
        };
        emit_jy_io(
            self.def.name,
            &run_id,
            &query,
            &url,
            codex_utils_io_log::Phase::Done,
            Some(status.as_u16()),
            io_started.elapsed().as_millis(),
            None,
            Some(&raw),
        );
        // 源 `execute` 1407 行：整包 `parsed` 直传 `parseResponse`，由渲染函数自行找 `data/results`。
        // 此前提前解包 `data` 后再调金融渲染（其内部又找 `data`）必空，是 12 工具 `(无数据返回)` 主因。
        self.emit_completed_item(&call, &query, &url, started_at)
            .await;
        let text = if matches!(self.def.kind, JyToolKind::WebSearch) {
            render_websearch_response(&parsed)
        } else {
            render_financial_response(&parsed, self.def.name)
        };
        Ok(Box::new(JyOutput::new(text)))
    }

    async fn emit_started_item(&self, call: &ToolCall<'_>, query: &str, url: &str) {
        let _ = call
            .turn_item_emitter
            .emit_started(self.turn_item(call, query, url, "inProgress", None, None))
            .await;
    }

    async fn emit_completed_item(
        &self,
        call: &ToolCall<'_>,
        query: &str,
        url: &str,
        started_at: std::time::Instant,
    ) {
        let duration_ms = u64::try_from(started_at.elapsed().as_millis()).ok();
        let _ = call
            .turn_item_emitter
            .emit_completed(self.turn_item(call, query, url, "completed", None, duration_ms))
            .await;
    }

    async fn emit_failed_item(
        &self,
        call: &ToolCall<'_>,
        query: &str,
        url: &str,
        started_at: std::time::Instant,
        reason: &str,
    ) {
        let duration_ms = u64::try_from(started_at.elapsed().as_millis()).ok();
        let _ = call
            .turn_item_emitter
            .emit_completed(self.turn_item(
                call,
                query,
                url,
                "failed",
                Some(reason.to_string()),
                duration_ms,
            ))
            .await;
    }

    fn turn_item(
        &self,
        call: &ToolCall<'_>,
        query: &str,
        url: &str,
        status: &str,
        error: Option<String>,
        duration_ms: Option<u64>,
    ) -> ExtensionTurnItem {
        ExtensionTurnItem {
            item: ExtensionItem::JyQuery(JyQueryItem {
                id: call.call_id.clone(),
                tool: self.def.name.to_string(),
                query: query.to_string(),
                status: status.to_string(),
                endpoint: Some(url.to_string()),
                error,
                duration_ms,
            }),
            legacy_events: Vec::new(),
        }
    }

    /// Emits the failed visible item and returns the model-visible error.
    async fn fail(
        &self,
        call: &ToolCall<'_>,
        query: &str,
        url: &str,
        started_at: std::time::Instant,
        kind: &str,
        detail: &str,
    ) -> FunctionCallError {
        let reason = format!("{kind}: {detail}");
        self.emit_failed_item(call, query, url, started_at, &reason)
            .await;
        FunctionCallError::RespondToModel(upstream_failure_to_model(
            self.def.name,
            url,
            kind,
            detail,
        ))
    }
}

/// 统一 IO 日志收尾记录（JY 工具通用）：summary + url/error/body 明细。
///
/// - `phase=Done` 带状态码、耗时与上游响应体；
/// - `phase=Fail` 带状态码（可能为空）、耗时、错误文案与上游响应体（若有）。
#[allow(clippy::too_many_arguments)]
fn emit_jy_io(
    tool: &str,
    run_id: &str,
    query: &str,
    url: &str,
    phase: codex_utils_io_log::Phase,
    status: Option<u16>,
    latency_ms: u128,
    error: Option<&str>,
    response_body: Option<&str>,
) {
    let mut record =
        codex_utils_io_log::IoLogRecord::new(codex_utils_io_log::Source::Jy, phase, "POST", url)
            .latency(latency_ms)
            .field("tool", tool.to_string())
            .field("turn", run_id.to_string())
            .field(
                "query",
                format!("\"{}\"", codex_utils_io_log::one_line(query)),
            )
            .detail("url", url);
    if let Some(status) = status {
        record = record.status(status);
    }
    if let Some(error) = error {
        record = record
            .field(
                "error",
                codex_utils_io_log::truncate_chars(&codex_utils_io_log::one_line(error), 300),
            )
            .detail("error", error);
    }
    if let Some(body) = response_body {
        // JSON 响应按 JSON 打码（token/password 类键），非 JSON 原文照打（已截断）。
        let detail = match serde_json::from_str::<serde_json::Value>(body) {
            Ok(parsed) => codex_utils_io_log::json_detail(&parsed),
            Err(_) => codex_utils_io_log::one_line(body),
        };
        record = record
            .field("bytes", body.len().to_string())
            .detail("body", detail);
    }
    codex_utils_io_log::emit(record);
}

fn build_request_body(
    def: &JyToolDef,
    query: &str,
    api_name: &str,
    session_id: &str,
    query_id: &str,
    args: &serde_json::Value,
    default_tool_type: &str,
) -> serde_json::Value {
    // WebSearch 独立分支：对齐源 `buildBody` 820-830 行（`q/count/text_*` 必填）。
    // 源外层 `execute` 仍以 `gildata-claw` 覆盖 `agent_id`，此处同样先填 `1` 再由公共尾覆盖。
    if matches!(def.kind, JyToolKind::WebSearch) {
        let count = args
            .get("count")
            .and_then(serde_json::Value::as_i64)
            .or_else(|| args.get("count").and_then(|v| v.as_u64().map(|n| n as i64)))
            .unwrap_or(WEB_SEARCH_DEFAULT_COUNT);
        let default_tool_type = default_tool_type.trim();
        let default_tool_type = if default_tool_type.is_empty() {
            WEB_SEARCH_DEFAULT_TOOL_TYPE
        } else {
            default_tool_type
        };
        let tool_type = args
            .get("tool_type")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or(default_tool_type);
        let agent_name = args
            .get("agent_name")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or(WEB_SEARCH_DEFAULT_AGENT_NAME);
        let request_type = args
            .get("request_type")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or(WEB_SEARCH_DEFAULT_REQUEST_TYPE);
        return serde_json::json!({
            "q": query,
            "count": count,
            "text_decorations": true,
            "text_format": "HTML",
            "tool_type": tool_type,
            "user_key": WEB_SEARCH_USER_KEY,
            "agent_id": "gildata-claw",
            "agent_name": agent_name,
            "request_type": request_type,
            "session_id": session_id,
            "query_id": query_id,
        });
    }
    let mut body = serde_json::Map::new();
    body.insert(
        "query".to_string(),
        serde_json::Value::String(query.to_string()),
    );
    match def.kind {
        JyToolKind::QueryOnly => {}
        JyToolKind::WebSearch => {
            // 已在函数顶部提前返回，此分支不可达，仅为穷尽匹配。
        }
        JyToolKind::SelectedApi(fixed) => {
            if def.name == "JY-FinancedataAPI" {
                if !api_name.is_empty() {
                    body.insert(
                        "selected_apis".to_string(),
                        serde_json::json!([{ "api_name": api_name }]),
                    );
                }
            } else if !fixed.is_empty() {
                body.insert(
                    "selected_apis".to_string(),
                    serde_json::json!([{ "api_name": fixed }]),
                );
                // 源 734/742 行：选股/选基带 `top_k:-1` 全量返回，其余筛选工具不带。
                if def.name == "JY-StockMultipleFactorFilter"
                    || def.name == "JY-FundMultipleFactorFilter"
                {
                    body.insert("top_k".to_string(), serde_json::json!(-1));
                }
            }
        }
        JyToolKind::SelectedKb {
            kb_id,
            kb_name,
            metadata,
        } => {
            body.insert(
                "selected_kbs".to_string(),
                serde_json::json!([{ "kb_id": kb_id, "kb_name": kb_name, "metadata": metadata }]),
            );
        }
    }
    body.insert(
        "agent_id".to_string(),
        serde_json::Value::String("gildata-claw".to_string()),
    );
    body.insert(
        "session_id".to_string(),
        serde_json::Value::String(session_id.to_string()),
    );
    body.insert(
        "query_id".to_string(),
        serde_json::Value::String(query_id.to_string()),
    );
    serde_json::Value::Object(body)
}

fn truncate_err(s: &str) -> String {
    s.chars().take(500).collect()
}

/// 把上游失败渲染成模型可读的文本：模型据此决定重试/换口径/告知用户。
fn upstream_failure_to_model(tool: &str, url: &str, kind: &str, detail: &str) -> String {
    format!(
        "{tool} {kind}. endpoint={url}. detail={detail}. The tool call failed; report the failure to the user or retry with a different query instead of inventing data."
    )
}

impl ToolExecutor<ToolCall<'_>> for JyTool {
    fn tool_name(&self) -> ToolName {
        ToolName::new(None, self.def.name.to_string())
    }

    fn spec(&self) -> ToolSpec {
        let parameters_value = Self::parameters_for_def(self.def);
        let parameters = parse_tool_input_schema(&parameters_value).unwrap_or_else(|_| {
            parse_tool_input_schema(&serde_json::json!({
                "type": "object",
                "properties": { "query": { "type": "string" } }
            }))
            .unwrap_or_else(|_| {
                // 最后兜底：空对象 schema 不应失败；失败则用最小合法 schema。
                parse_tool_input_schema(&serde_json::json!({"type": "object"}))
                    .unwrap_or_else(|_| panic!("jy parameters schema should parse"))
            })
        });
        ToolSpec::Function(ResponsesApiTool {
            name: self.def.name.to_string(),
            description: format!("{} | {}", self.def.label, self.def.description),
            strict: false,
            parameters,
            output_schema: None,
            defer_loading: None,
        })
    }

    fn exposure(&self) -> ToolExposure {
        ToolExposure::Direct
    }

    fn supports_parallel_tool_calls(&self) -> bool {
        true
    }

    fn handle<'a>(&'a self, call: ToolCall<'a>) -> codex_extension_api::ToolExecutorFuture<'a>
    where
        ToolCall<'a>: 'a,
    {
        Box::pin(self.handle_call(call))
    }
}

#[cfg(test)]
mod tests {
    use super::build_request_body;
    use crate::defs::JY_TOOL_DEFINITIONS;
    use pretty_assertions::assert_eq;

    /// End-to-end: the JY rows really land in the log file with url/headers/body details,
    /// and the upstream token never reaches the file.
    #[test]
    fn jy_rows_land_on_disk_masked() {
        let dir = std::env::temp_dir().join(format!("jy-io-log-e2e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("io-requests-2026-11-24.log");

        let headers = [
            ("content-type", "application/json".to_string()),
            ("authorization", "Bearer jy-secret-token".to_string()),
            ("x-module-id", "claw".to_string()),
        ];
        let body = serde_json::json!({"query": "茅台的营收", "agent_id": "gildata-claw"});
        let req = codex_utils_io_log::IoLogRecord::new(
            codex_utils_io_log::Source::Jy,
            codex_utils_io_log::Phase::Req,
            "POST",
            "https://test.webhome.in.gildata.com/cloudtest/assistant/v2/query_agent_chat",
        )
        .field("tool", "JY-FinancedataAPI")
        .field("turn", "turn-1")
        .field("query", "\"茅台的营收\"")
        .detail(
            "url",
            "https://test.webhome.in.gildata.com/cloudtest/assistant/v2/query_agent_chat",
        )
        .detail(
            "headers",
            codex_utils_io_log::redact_headers(
                headers.iter().map(|(name, value)| (*name, value.as_str())),
            ),
        )
        .detail("body", codex_utils_io_log::json_detail(&body));
        codex_utils_io_log::append_block_to(&path, &req.render());

        let done = codex_utils_io_log::IoLogRecord::new(
            codex_utils_io_log::Source::Jy,
            codex_utils_io_log::Phase::Done,
            "POST",
            "https://test.webhome.in.gildata.com/cloudtest/assistant/v2/query_agent_chat",
        )
        .status(200)
        .latency(812)
        .field("tool", "JY-FinancedataAPI")
        .field("bytes", "42")
        .detail("body", "{\"code\":0,\"data\":{\"revenue\":123}}");
        codex_utils_io_log::append_block_to(&path, &done.render());

        let raw = std::fs::read(&path).expect("log written");
        let text = String::from_utf8(raw[3..].to_vec()).expect("utf-8");
        assert!(!text.contains("jy-secret-token"), "token leaked: {text}");
        assert!(text.contains("authorization=***"), "text={text}");
        assert!(text.contains("| jy    | REQ  POST "), "text={text}");
        assert!(text.contains("tool=JY-FinancedataAPI"), "text={text}");
        assert!(
            text.contains("url: https://test.webhome.in.gildata.com"),
            "text={text}"
        );
        assert!(text.contains("茅台的营收"), "text={text}");
        assert!(text.contains("| jy    | DONE POST "), "text={text}");
        assert!(text.contains("-> 200 |"), "text={text}");
        assert!(text.contains("812ms"), "text={text}");
        assert!(text.contains("\"revenue\":123"), "text={text}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn empty_args() -> serde_json::Value {
        serde_json::Value::Null
    }

    #[test]
    fn fin_filter_includes_selected_api() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-StockMultipleFactorFilter")
            .unwrap_or_else(|| panic!("missing stock filter"));
        let body = build_request_body(def, "市盈率小于20", "", "s1", "q1", &empty_args(), "aliyun");
        assert_eq!(
            body.get("selected_apis"),
            Some(&serde_json::json!([{ "api_name": "StockMultipleFactorFilter" }]))
        );
        // 源 742 行：选股全量 `top_k:-1`。
        assert_eq!(body.get("top_k"), Some(&serde_json::json!(-1)));
    }

    #[test]
    fn fund_filter_includes_top_k() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-FundMultipleFactorFilter")
            .unwrap_or_else(|| panic!("missing fund filter"));
        let body = build_request_body(
            def,
            "近一年收益前十",
            "",
            "s1",
            "q1",
            &empty_args(),
            "aliyun",
        );
        assert_eq!(body.get("top_k"), Some(&serde_json::json!(-1)));
    }

    #[test]
    fn bond_filter_omits_top_k() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-BondMultipleFactorFilter")
            .unwrap_or_else(|| panic!("missing bond filter"));
        let body = build_request_body(def, "AAA城投", "", "s1", "q1", &empty_args(), "aliyun");
        assert_eq!(body.get("top_k"), None);
    }

    #[test]
    fn fin_api_without_name_omits_selected_apis() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-FinancedataAPI")
            .unwrap_or_else(|| panic!("missing fin api"));
        let body = build_request_body(
            def,
            "哪些板块涨幅居前",
            "",
            "s1",
            "q1",
            &empty_args(),
            "aliyun",
        );
        assert_eq!(body.get("selected_apis"), None);
    }

    #[test]
    fn web_search_body_has_required_contract_fields() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-WebSearch")
            .unwrap_or_else(|| panic!("missing web search"));
        let body = build_request_body(
            def,
            "今日A股市场行情",
            "",
            "s1",
            "q1",
            &empty_args(),
            "aliyun",
        );
        assert_eq!(
            body.get("q"),
            Some(&serde_json::Value::String("今日A股市场行情".to_string()))
        );
        assert!(body.get("user_key").is_some());
        assert!(body.get("request_type").is_some());
        assert_eq!(body.get("query"), None);
    }

    #[test]
    fn web_search_uses_config_default_tool_type() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-WebSearch")
            .unwrap_or_else(|| panic!("missing web search"));
        let body = build_request_body(def, "q", "", "s1", "q1", &empty_args(), "custom-type");
        assert_eq!(
            body.get("tool_type"),
            Some(&serde_json::Value::String("custom-type".to_string()))
        );
    }

    #[test]
    fn financial_body_keeps_query_and_upstream_ids() {
        let def = JY_TOOL_DEFINITIONS
            .iter()
            .find(|d| d.name == "JY-FinQuery")
            .unwrap_or_else(|| panic!("missing fin query"));
        let body = build_request_body(
            def,
            "贵州茅台最新总市值",
            "",
            "s1",
            "q1",
            &empty_args(),
            "aliyun",
        );
        assert_eq!(
            body.get("query"),
            Some(&serde_json::Value::String("贵州茅台最新总市值".to_string()))
        );
        assert_eq!(
            body.get("session_id"),
            Some(&serde_json::Value::String("s1".to_string()))
        );
        assert_eq!(
            body.get("query_id"),
            Some(&serde_json::Value::String("q1".to_string()))
        );
    }
}
