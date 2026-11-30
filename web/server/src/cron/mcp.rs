//! Cron 内置 MCP Server：给上游 app-server 当普通 MCP 客户端连过来，模型直调建定时任务。
//!
//! 传输：Streamable HTTP，无状态（stateless），`POST /mcp/cron` 单端点，`GET` 直接 405。
//! 对齐 `codex-rs/rmcp-client` 的 wiremock 测试口径：单 JSON-RPC 返回
//! `{"jsonrpc":"2.0","id":..,"result":..}`，通知（无 id）回 202 空体。
//!
//! 工具 8 个：`cron_create/cron_update/cron_delete/cron_list/cron_get/cron_runs/cron_run_now/cron_workspaces`。
//! `cron_list` 回包里带 `status` 快照；`cron_workspaces` 列工作区供cwd缺省确认。
//!
//! 鉴权：不走 `AppState.auth`（上游没有浏览器 token），依赖本服务只绑 `127.0.0.1`
//! 的 loopback 隔离；公网打不进来。
//!
//! 隐藏：`CRON_MCP_NAME="cron"`，`handlers/mcp.rs` 的列表/详情/改删统一过滤，
//! 前端 `McpConfigPage/McpPanel` 再过滤一次；上游 `config.toml [mcp_servers.cron]`
//! 仍保留，模型可见。

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::Value;

use crate::infra::state::AppState;

use super::types::{CreateJob, Delivery, RunTrigger, Schedule, UpdateJob};

/// 内置 cron MCP 在上游/本地统一用的名字（隐藏过滤全靠它）。
pub const CRON_MCP_NAME: &str = "cron";
const CRON_MCP_VERSION: &str = "0.1.0";
/// 微信推送间隔下限（毫秒）：受微信平台限制，单任务最低 30 分钟（对标 `CronForm`）。
const WEIXIN_MIN_INTERVAL_MS: i64 = 30 * 60 * 1000;

/// 上游 `config.toml [mcp_servers.cron]` 的 URL（本机 loopback）。
pub fn cron_mcp_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp/cron")
}

/// `GET /mcp/cron`：stateless 不开 SSE，直接 405，提示用 POST。
pub async fn mcp_cron_get() -> impl IntoResponse {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        Json(serde_json::json!({
            "jsonrpc": "2.0",
            "error": { "code": -32600, "message": "method not allowed, use POST /mcp/cron" },
        })),
    )
}

/// `POST /mcp/cron`：单 JSON-RPC 或批量数组；通知回 202。
pub async fn mcp_cron_post(State(s): State<AppState>, Json(body): Json<Value>) -> Response {
    if let Some(arr) = body.as_array() {
        let mut out = Vec::new();
        for item in arr {
            if let Some(resp) = handle_single(&s, item).await {
                out.push(resp);
            }
        }
        return (StatusCode::OK, Json(Value::Array(out))).into_response();
    }
    match handle_single(&s, &body).await {
        Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

/// 单条 JSON-RPC 处理；返回 `None` 表示通知（回 202）。
async fn handle_single(s: &AppState, body: &Value) -> Option<Value> {
    let method = body.get("method").and_then(|v| v.as_str()).unwrap_or("");
    // 无 id 即通知，直接 202（`?` 在 Option 返回里即提前回 None）。
    let id = body.get("id").cloned()?;
    let params = body.get("params").cloned().unwrap_or(Value::Null);
    match method {
        "initialize" => Some(ok(&id, initialize_result(&params))),
        "notifications/initialized" => None,
        "ping" => Some(ok(&id, serde_json::json!({}))),
        "server/discover" => Some(ok(&id, discover_result())),
        "tools/list" => Some(ok(&id, tools_list_result())),
        "tools/call" => Some(dispatch_tool_call(s, &id, &params).await),
        _ => Some(err(&id, -32601, format!("method not found: {method}"))),
    }
}

fn ok(id: &Value, result: Value) -> Value {
    serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn err(id: &Value, code: i32, message: String) -> Value {
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message },
    })
}

fn initialize_result(params: &Value) -> Value {
    let client_ver = params
        .get("protocolVersion")
        .and_then(|v| v.as_str())
        .unwrap_or("2025-06-18");
    serde_json::json!({
        "protocolVersion": client_ver,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": CRON_MCP_NAME, "version": CRON_MCP_VERSION },
    })
}

fn discover_result() -> Value {
    serde_json::json!({
        "resultType": "complete",
        "supportedVersions": ["2026-07-28", "2025-06-18", "2025-03-26", "2024-11-05"],
        "capabilities": { "tools": {} },
        "_meta": {
            "io.modelcontextprotocol/serverInfo": {
                "name": CRON_MCP_NAME,
                "version": CRON_MCP_VERSION,
            },
        },
        "ttlMs": 0,
        "cacheScope": "private",
    })
}

fn tools_list_result() -> Value {
    serde_json::json!({
        "resultType": "complete",
        "tools": tool_defs(),
    })
}

fn tool_defs() -> Vec<Value> {
    vec![
        serde_json::json!({
            "name": "cron_create",
            "description": "创建定时任务。用户说“每天9点提醒…/每30分钟检查…/明天15点做…”时调用。schedule三种：cron定时（每天9点→{\"kind\":\"cron\",\"expr\":\"0 9 * * *\",\"tz\":\"Asia/Shanghai\"}；每周一9点→{\"kind\":\"cron\",\"expr\":\"0 9 * * 1\",\"tz\":\"Asia/Shanghai\"}）、间隔（每30分钟→{\"kind\":\"every\",\"everyMs\":1800000}）、单次（明天15点→{\"kind\":\"at\",\"at\":\"2026-11-17T15:00:00+08:00\"}，支持RFC3339/YYYY-MM-DD HH:MM:SS/毫秒串）。payload默认{\"kind\":\"agentTurn\",\"message\":\"…\"}+sessionTarget:\"isolated\"；仅用户明说往当前会话注入才用systemEvent+main。delivery默认{\"mode\":\"none\"}，要推送才{\"mode\":\"announce\",\"targets\":[{\"channel\":\"wecom|weixin|feishu\"}]}，微信间隔<30分钟会自动钳到30分钟。缺时间或任务二选一缺失必须先反问，不许编默认值。timezone缺省Asia/Shanghai。cwd缺省自动用当前工作区（服务端第一个工作区）；多工作区不确定时先调cron_workspaces确认。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "任务名，必填，如“每日盘前提醒”" },
                    "description": { "type": "string" },
                    "schedule": { "type": "object", "description": "{\"kind\":\"cron|every|at\", ...} 见本工具描述示例。监控任务使用 mode:\"monitor\"。有独立设置的执行频率时，用该频率填写 schedule；缺少独立设置时，再从提示词中明确的监控频率提取。保存后的 schedule 决定实际频率。" },
                    "payload": { "type": "object", "description": "{\"kind\":\"agentTurn\",\"message\":\"…\"} 或 {\"kind\":\"systemEvent\",\"text\":\"…\"}" },
                    "sessionTarget": { "type": "string", "description": "main|isolated|current|session:<threadId>，缺省isolated" },
                    "wakeMode": { "type": "string", "description": "now|nextHeartbeat，缺省now" },
                    "delivery": { "type": "object", "description": "{\"mode\":\"none|announce|webhook\",\"targets\":[{\"channel\":\"wecom|weixin|feishu\"}]}" },
                    "cwd": { "type": "string", "description": "工作目录，缺省自动用当前工作区（第一个工作区），多工作区先调cron_workspaces确认" },
                    "enabled": { "type": "boolean" },
                    "deleteAfterRun": { "type": "boolean" },
                    "validFrom": { "type": "string" },
                    "validTo": { "type": "string" }
                },
                "required": ["name", "schedule", "payload"]
            },
        }),
        serde_json::json!({
            "name": "cron_update",
            "description": "按id改定时任务。改时间/任务内容/推送/开关都走它，字段与cron_create同名，schedule/payload/delivery等全可选，只传要改的。已保存的监控频率由schedule决定，仅编辑提示词时保留当前schedule；用户明确要求改频率时才更新schedule。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "description": { "type": "string" },
                    "schedule": { "type": "object" },
                    "payload": { "type": "object" },
                    "sessionTarget": { "type": "string" },
                    "wakeMode": { "type": "string" },
                    "delivery": { "type": "object" },
                    "cwd": { "type": "string" },
                    "enabled": { "type": "boolean" },
                    "deleteAfterRun": { "type": "boolean" },
                    "validFrom": { "type": "string" },
                    "validTo": { "type": "string" }
                },
                "required": ["id"]
            },
        }),
        serde_json::json!({
            "name": "cron_delete",
            "description": "按id删除定时任务，删前最好先cron_get确认名字。",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            },
        }),
        serde_json::json!({
            "name": "cron_list",
            "description": "列出全部定时任务（含status快照：jobs/enabled/running/nextRunAtMs）。用户问“有哪些定时/帮我看看定时”时调用；新建前多工作区 uncertain cwd 时先调cron_workspaces确认。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "enabledOnly": { "type": "boolean", "description": "只看启用的" }
                }
            },
        }),
        serde_json::json!({
            "name": "cron_get",
            "description": "按id查单个定时任务详情。",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            },
        }),
        serde_json::json!({
            "name": "cron_runs",
            "description": "查单个任务最近运行日志（状态/耗时/投递/输出摘要），用户问“跑得怎么样/上次跑成功没”时调用。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "limit": { "type": "integer", "description": "条数，缺省20，最大200" }
                },
                "required": ["id"]
            },
        }),
        serde_json::json!({
            "name": "cron_run_now",
            "description": "手动立即触发一次（跳过交易日/时段闸门），异步执行并立刻返回；结果稍后用 cron_runs 查。用户说“现在跑一下/测试一下”时调用。",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            },
        }),
        serde_json::json!({
            "name": "cron_workspaces",
            "description": "列出可用工作区（id/name/cwd）。cron_create缺cwd会自动用第一个（即当前工作区）；多工作区不确定时调它确认后再填cwd。",
            "inputSchema": {
                "type": "object",
                "properties": {},
            },
        }),
    ]
}

async fn dispatch_tool_call(s: &AppState, id: &Value, params: &Value) -> Value {
    let name = params
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let args = params.get("arguments").cloned().unwrap_or(Value::Null);
    let out = match name.as_str() {
        "cron_create" => tool_create(s, &args).await,
        "cron_update" => tool_update(s, &args).await,
        "cron_delete" => tool_delete(s, &args).await,
        "cron_list" => tool_list(s, &args).await,
        "cron_get" => tool_get(s, &args).await,
        "cron_runs" => tool_runs(s, &args).await,
        "cron_run_now" => tool_run_now(s, &args).await,
        "cron_workspaces" => tool_workspaces(s).await,
        _ => ToolOut::err(format!("unknown tool: {name}")),
    };
    out.into_result(id)
}

/// MCP `tools/call` 统一回包：成功 `isError:false`，失败 `isError:true`（模型可见文本，不抛）。
struct ToolOut {
    text: String,
    is_error: bool,
}

impl ToolOut {
    fn ok(text: String) -> Self {
        Self {
            text,
            is_error: false,
        }
    }
    fn err(text: String) -> Self {
        Self {
            text,
            is_error: true,
        }
    }
    fn into_result(self, id: &Value) -> Value {
        serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "resultType": "complete",
                "content": [{ "type": "text", "text": self.text }],
                "isError": self.is_error,
            },
        })
    }
}

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
}

async fn tool_create(s: &AppState, args: &Value) -> ToolOut {
    let mut v = args.clone();
    // 兼容模型把 schedule/payload 写成 JSON 字符串的情形。
    for k in ["schedule", "payload", "delivery", "failureAlert"] {
        if let Some(raw) = v.get(k).and_then(|x| x.as_str()) {
            if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
                if let Some(m) = v.as_object_mut() {
                    m.insert(k.to_string(), parsed);
                }
            }
        }
    }
    let mut req: CreateJob = match serde_json::from_value(v) {
        Ok(r) => r,
        Err(e) => {
            return ToolOut::err(format!(
                "参数不合法（缺name/schedule/payload或形状不对）: {e}。缺时间或任务必须先反问，不许编默认值。"
            ));
        }
    };
    // cwd缺省默认当前工作区（服务端第一个工作区），保证对话列表按cwd过滤可见。
    let mut defaulted_cwd: Option<String> = None;
    if req.cwd.as_ref().is_none_or(|c| c.trim().is_empty()) {
        let ws = s.store.list().await;
        if let Some(first) = ws.first() {
            req.cwd = Some(first.cwd.clone());
            defaulted_cwd = Some(format!("{}（{}）", first.name, first.cwd));
        }
    }
    let clamped = clamp_weixin_schedule(&mut req.schedule, req.delivery.as_ref());
    match s.cron.create(req).await {
        Ok(job) => {
            let next = job
                .state
                .next_run_at_ms
                .map(|n| n.to_string())
                .unwrap_or_else(|| "无下次（at已过期或被日历闸门挡住）".to_string());
            let mut text = format!(
                "已创建定时任务：{}（id={}），下次运行nextRunAtMs={}，去Cron页可看。",
                job.name, job.id, next
            );
            if let Some(w) = defaulted_cwd {
                text.push_str(&format!("（已默认当前工作区{w}）"));
            }
            if clamped {
                text.push_str("（微信推送间隔<30分钟，已自动钳到30分钟）");
            }
            text.push('\n');
            if let Ok(js) = serde_json::to_string(&job) {
                text.push_str(&js);
            }
            ToolOut::ok(text)
        }
        Err(e) => ToolOut::err(format!("创建失败：{e}")),
    }
}

async fn tool_update(s: &AppState, args: &Value) -> ToolOut {
    let Some(id) = arg_str(args, "id") else {
        return ToolOut::err("缺id：cron_update需要{\"id\":\"…\"}".to_string());
    };
    if id.trim().is_empty() {
        return ToolOut::err("id不能为空".to_string());
    }
    let mut v = args.clone();
    if let Some(m) = v.as_object_mut() {
        m.remove("id");
    }
    for k in ["schedule", "payload", "delivery", "failureAlert"] {
        if let Some(raw) = v.get(k).and_then(|x| x.as_str()) {
            if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
                if let Some(m) = v.as_object_mut() {
                    m.insert(k.to_string(), parsed);
                }
            }
        }
    }
    let mut patch: UpdateJob = match serde_json::from_value(v) {
        Ok(p) => p,
        Err(e) => return ToolOut::err(format!("补丁不合法：{e}")),
    };
    // 钳制需要同时看新老值：先读旧任务的 delivery 做判断。
    if let Some(sched) = patch.schedule.as_mut() {
        let current = s.cron.store().get(&id).await;
        let eff_delivery = patch
            .delivery
            .as_ref()
            .and_then(|d| d.clone())
            .or_else(|| current.and_then(|j| j.delivery));
        let clamped = clamp_weixin_schedule(sched, eff_delivery.as_ref());
        match s.cron.update(&id, patch).await {
            Ok(job) => {
                let mut text = format!("已更新定时任务：{}（id={}）。", job.name, job.id);
                if clamped {
                    text.push_str("（微信推送间隔<30分钟，已自动钳到30分钟）");
                }
                ToolOut::ok(text)
            }
            Err(e) => ToolOut::err(format!("更新失败：{e}")),
        }
    } else {
        match s.cron.update(&id, patch).await {
            Ok(job) => ToolOut::ok(format!("已更新定时任务：{}（id={}）。", job.name, job.id)),
            Err(e) => ToolOut::err(format!("更新失败：{e}")),
        }
    }
}

async fn tool_delete(s: &AppState, args: &Value) -> ToolOut {
    let Some(id) = arg_str(args, "id") else {
        return ToolOut::err("缺id：cron_delete需要{\"id\":\"…\"}".to_string());
    };
    if s.cron.store().remove(&id).await {
        ToolOut::ok(format!("已删除定时任务 id={id}。"))
    } else {
        ToolOut::err(format!("删除失败：cron job {id} not found"))
    }
}

async fn tool_list(s: &AppState, args: &Value) -> ToolOut {
    let enabled_only = args
        .get("enabledOnly")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut jobs = s.cron.store().list().await;
    if enabled_only {
        jobs.retain(|j| j.enabled);
    }
    let status = s.cron.status_snapshot().await;
    let body = serde_json::json!({ "jobs": jobs, "status": status });
    ToolOut::ok(body.to_string())
}

async fn tool_get(s: &AppState, args: &Value) -> ToolOut {
    let Some(id) = arg_str(args, "id") else {
        return ToolOut::err("缺id：cron_get需要{\"id\":\"…\"}".to_string());
    };
    match s.cron.store().get(&id).await {
        Some(job) => match serde_json::to_string(&job) {
            Ok(js) => ToolOut::ok(js),
            Err(e) => ToolOut::err(format!("序列化失败：{e}")),
        },
        None => ToolOut::err(format!("cron job {id} not found")),
    }
}

async fn tool_runs(s: &AppState, args: &Value) -> ToolOut {
    let Some(id) = arg_str(args, "id") else {
        return ToolOut::err("缺id：cron_runs需要{\"id\":\"…\"}".to_string());
    };
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(20)
        .clamp(1, 200) as usize;
    if s.cron.store().get(&id).await.is_none() {
        return ToolOut::err(format!("cron job {id} not found"));
    }
    let runs = s.cron.runs().list_for_job(&id, limit).await;
    ToolOut::ok(serde_json::json!({ "runs": runs }).to_string())
}

async fn tool_run_now(s: &AppState, args: &Value) -> ToolOut {
    let Some(id) = arg_str(args, "id") else {
        return ToolOut::err("缺id：cron_run_now需要{\"id\":\"…\"}".to_string());
    };
    // 异步触发：模型侧不能等一整轮 turn（可能几十分钟），立即回「已开始」。
    match s.cron.run_now_detached(&id, RunTrigger::Manual).await {
        Ok(run_id) => ToolOut::ok(format!(
            "已触发一次执行（id={id}，runId={run_id}，异步运行中）。稍后用 cron_runs 查询结果，不要立刻重复触发。"
        )),
        Err(e) => ToolOut::err(format!("手动触发失败：{e}")),
    }
}

async fn tool_workspaces(s: &AppState) -> ToolOut {
    let ws = s.store.list().await;
    ToolOut::ok(serde_json::json!({ "workspaces": ws }).to_string())
}

/// 微信推送间隔钳制：`everyMs<30min` 且投递含微信时抬到 30min，返回是否钳过。
fn clamp_weixin_schedule(schedule: &mut Schedule, delivery: Option<&Delivery>) -> bool {
    let Some(d) = delivery else {
        return false;
    };
    if !delivery_has_weixin(d) {
        return false;
    }
    if let Schedule::Every { every_ms, .. } = schedule {
        if *every_ms < WEIXIN_MIN_INTERVAL_MS {
            *every_ms = WEIXIN_MIN_INTERVAL_MS;
            return true;
        }
    }
    false
}

fn delivery_has_weixin(d: &Delivery) -> bool {
    let norm = |s: &str| {
        let v = s.trim().to_lowercase();
        v == "weixin" || v == "wechat" || v == "wx" || v == "openclaw-weixin"
    };
    let mode_s = format!("{:?}", d.mode).to_lowercase();
    if mode_s.contains("weixin") {
        return true;
    }
    if let Some(c) = d.channel.as_deref() {
        if norm(c) {
            return true;
        }
    }
    if let Some(ts) = d.targets.as_deref() {
        for t in ts {
            if norm(&t.channel) {
                return true;
            }
        }
    }
    false
}

/// 启动时确保上游有 `[mcp_servers.cron]` 并热加载；上游没起就重试，不阻断主服务。
pub async fn ensure_cron_mcp_upstream(
    codex_home: std::path::PathBuf,
    upstream_ws: String,
    port: u16,
) {
    use std::time::Duration;
    let url = cron_mcp_url(port);
    for attempt in 1..=6 {
        let entry = crate::gateway::mcp_bridge::McpSyncEntry {
            server_type: "streamable_http".to_string(),
            url: Some(url.clone()),
            headers: None,
            command: None,
            args: None,
            env: None,
            enabled: Some(true),
            tools: None,
            timeout_ms: None,
        };
        match crate::gateway::mcp_bridge::sync_entry_to_upstream(&codex_home, CRON_MCP_NAME, &entry)
        {
            Ok(_) => {
                match crate::gateway::mcp_bridge::trigger_upstream_reload(&upstream_ws).await {
                    Ok(()) => {
                        tracing::info!("cron mcp ensured at {url} (attempt {attempt})");
                        return;
                    }
                    Err(e) => {
                        tracing::warn!("cron mcp reload failed (attempt {attempt}): {e}");
                    }
                }
            }
            Err(e) => {
                tracing::warn!("cron mcp sync failed (attempt {attempt}): {e}");
            }
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    tracing::warn!("cron mcp ensure gave up after retries");
}
