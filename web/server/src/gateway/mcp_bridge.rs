//! MCP 上游桥：短连 `app-server` 查真状态 + 触发热加载 + 写穿 `config.toml`。
//!
//! - `fetch_upstream_status` 调 `mcpServerStatus/list`（`app-server-protocol/.../common.rs:1268` 实有），
//!   参数 `{"detail":"toolsAndAuthOnly"}` 与前端 `codex.ts::fetchMcp` 一致；
//! - `trigger_upstream_reload` 调 `config/mcpServer/reload`（`common.rs:1262` 实有 `McpServerRefresh` 空参）；
//! - 均为短连（建连→initialize→initialized→request→关），失败返回 Err，调用方降级，不抛。
//! - 写穿：`sync_entry_to_upstream/delete_entry_from_upstream` 直写
//!   `{codex_home}/config.toml [mcp_servers.*]`（`toml_edit` 保格式，只动目标表，原子 tmp+rename + `.bak`）。

use std::collections::HashMap;
use std::time::Duration;

const RPC_TIMEOUT_SECS: u64 = 12;

/// 上游单条状态（仅取展示所需字段）。
#[derive(Debug, Clone, Default)]
pub struct UpstreamMcpStatus {
    pub name: String,
    pub runtime_status: Option<String>,
    pub tool_count: usize,
}

async fn connect(
    url: &str,
) -> Result<
    (
        futures::stream::SplitSink<
            tokio_tungstenite::WebSocketStream<
                tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
            >,
            tokio_tungstenite::tungstenite::Message,
        >,
        futures::stream::SplitStream<
            tokio_tungstenite::WebSocketStream<
                tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
            >,
        >,
    ),
    String,
> {
    use futures::StreamExt;
    let (ws, _) = tokio_tungstenite::connect_async(url)
        .await
        .map_err(|e| format!("dial upstream {url} failed: {e}"))?;
    let (mut sink, mut stream) = ws.split();
    // initialize（与 `channels::ChannelConn::connect` 同口径）。
    let init_id = 1u64;
    let init_req = serde_json::json!({
        "id": init_id,
        "method": "initialize",
        "params": {"clientInfo": {"name": "xiaoq-web-mcp-bridge", "version": "0.1.0"}},
    });
    let text = serde_json::to_string(&init_req).map_err(|e| format!("encode initialize: {e}"))?;
    {
        use futures::SinkExt;
        sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
            .await
            .map_err(|e| format!("upstream send initialize: {e}"))?;
    }
    let deadline = tokio::time::Instant::now() + Duration::from_secs(RPC_TIMEOUT_SECS);
    loop {
        let msg = tokio::time::timeout_at(deadline, stream.next())
            .await
            .map_err(|_| "rpc timeout: initialize".to_string())?;
        let Some(msg) = msg else {
            return Err("upstream closed during initialize".to_string());
        };
        let msg = msg.map_err(|e| format!("upstream recv: {e}"))?;
        let txt = match msg {
            tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
            tokio_tungstenite::tungstenite::Message::Close(_) => {
                return Err("upstream closed during initialize".to_string());
            }
            _ => continue,
        };
        let v: serde_json::Value = serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
        if v.get("id").and_then(|i| i.as_u64()) == Some(init_id) {
            if let Some(err) = v.get("error") {
                return Err(format!("rpc initialize error: {err}"));
            }
            break;
        }
    }
    {
        use futures::SinkExt;
        let notify =
            serde_json::json!({"method": "initialized", "params": serde_json::Value::Null});
        let text =
            serde_json::to_string(&notify).map_err(|e| format!("encode initialized: {e}"))?;
        sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
            .await
            .map_err(|e| format!("upstream send initialized: {e}"))?;
    }
    Ok((sink, stream))
}

async fn request(
    sink: &mut futures::stream::SplitSink<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
        tokio_tungstenite::tungstenite::Message,
    >,
    stream: &mut futures::stream::SplitStream<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    >,
    next_id: u64,
    method: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use futures::{SinkExt, StreamExt};
    let req = serde_json::json!({"id": next_id, "method": method, "params": params});
    let text = serde_json::to_string(&req).map_err(|e| format!("encode rpc: {e}"))?;
    sink.send(tokio_tungstenite::tungstenite::Message::Text(text.into()))
        .await
        .map_err(|e| format!("upstream send: {e}"))?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(RPC_TIMEOUT_SECS);
    loop {
        let msg = tokio::time::timeout_at(deadline, stream.next())
            .await
            .map_err(|_| format!("rpc timeout: {method}"))?;
        let Some(msg) = msg else {
            return Err(format!("upstream closed during {method}"));
        };
        let msg = msg.map_err(|e| format!("upstream recv: {e}"))?;
        let txt = match msg {
            tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
            _ => continue,
        };
        let v: serde_json::Value = serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
        // 服务端反向请求（审批等）直接拒绝，不阻断。
        if v.get("id").is_some() && v.get("method").is_some() {
            let rid = v.get("id").cloned().unwrap_or(serde_json::Value::Null);
            let _ = sink
                .send(tokio_tungstenite::tungstenite::Message::Text(
                    serde_json::json!({"id": rid, "error": {"code": -32000, "message": "mcp-bridge: non-interactive"}})
                        .to_string()
                        .into(),
                ))
                .await;
            continue;
        }
        if v.get("id").and_then(|i| i.as_u64()) == Some(next_id) {
            if let Some(err) = v.get("error") {
                return Err(format!("rpc {method} error: {err}"));
            }
            return Ok(v.get("result").cloned().unwrap_or(serde_json::Value::Null));
        }
    }
}

/// 查上游真状态（`mcpServerStatus/list`，失败返回 Err 由调用方降级）。
pub async fn fetch_upstream_status(
    upstream_ws: &str,
) -> Result<HashMap<String, UpstreamMcpStatus>, String> {
    if upstream_ws.trim().is_empty() {
        return Err("upstream ws empty".to_string());
    }
    let (mut sink, mut stream) = connect(upstream_ws).await?;
    let result = request(
        &mut sink,
        &mut stream,
        2,
        "mcpServerStatus/list",
        serde_json::json!({"detail": "toolsAndAuthOnly"}),
    )
    .await;
    // 尽力关连接。
    {
        use futures::SinkExt;
        let _ = sink
            .send(tokio_tungstenite::tungstenite::Message::Close(None))
            .await;
    }
    let result = result?;
    let mut out = HashMap::new();
    let items = result
        .get("data")
        .and_then(|d| d.as_array())
        .cloned()
        .unwrap_or_default();
    for it in items {
        let name = it
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let runtime = it
            .get("runtimeStatus")
            .or_else(|| it.get("runtime_status"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let tool_count = it
            .get("tools")
            .and_then(|t| {
                t.as_array()
                    .map(|arr| arr.len())
                    .or_else(|| t.as_object().map(|obj| obj.len()))
            })
            .unwrap_or(0);
        out.insert(
            name.clone(),
            UpstreamMcpStatus {
                name,
                runtime_status: runtime,
                tool_count,
            },
        );
    }
    Ok(out)
}

/// 触发上游热加载（`config/mcpServer/reload` 空参，不需重启上游自身配置即生效）。
pub async fn trigger_upstream_reload(upstream_ws: &str) -> Result<(), String> {
    if upstream_ws.trim().is_empty() {
        return Err("upstream ws empty".to_string());
    }
    let (mut sink, mut stream) = connect(upstream_ws).await?;
    let result = request(
        &mut sink,
        &mut stream,
        2,
        "config/mcpServer/reload",
        serde_json::json!({}),
    )
    .await;
    {
        use futures::SinkExt;
        let _ = sink
            .send(tokio_tungstenite::tungstenite::Message::Close(None))
            .await;
    }
    result?;
    Ok(())
}

// ── 写穿 `WQCODE_HOME/config.toml [mcp_servers.*]`（`toml_edit` 保格式，只动目标表） ──

/// 写穿用条目（`handlers::mcp::McpServerEntry` 的子集，避免循环依赖）。
#[derive(Debug, Clone, Default)]
pub struct McpSyncEntry {
    pub server_type: String,
    pub url: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub command: Option<String>,
    pub args: Option<Vec<String>>,
    pub env: Option<HashMap<String, String>>,
    pub enabled: Option<bool>,
    pub tools: Option<Vec<String>>,
    pub timeout_ms: Option<u64>,
}

/// 上游 `config.toml` 路径（`{codex_home}/config.toml`）。
pub fn upstream_toml_path(codex_home: &std::path::Path) -> std::path::PathBuf {
    codex_home.join("config.toml")
}

fn is_valid_sync_name(name: &str) -> bool {
    let t = name.trim();
    !t.is_empty() && t.len() <= 128 && !t.contains('\n') && !t.contains('\r')
}

/// 同步单条到上游 TOML（合并写穿 + 原子替换 + `.bak` 备份）。
/// 映射（`config/src/mcp_types.rs` 实有字段，不编造）：
/// `stdio→{command,args,env}`；`http/streamable_http/sse→{url,http_headers=headers}`（上游只有两态）；
/// `enabled`直写；`timeoutMs→startup_timeout_ms`；`tools→enabled_tools`；其余丢弃；`bearer_token`永不写。
/// 成功返回 `toml` 路径字符串（供前端提示）。
pub fn sync_entry_to_upstream(
    codex_home: &std::path::Path,
    name: &str,
    e: &McpSyncEntry,
) -> Result<String, String> {
    let name = name.trim();
    if !is_valid_sync_name(name) {
        return Err("invalid server name".to_string());
    }
    let st = e.server_type.trim().to_lowercase();
    if !matches!(st.as_str(), "http" | "streamable_http" | "sse" | "stdio") {
        return Err("type must be http, streamable_http, sse, or stdio".to_string());
    }
    if st == "stdio" {
        let cmd = e.command.clone().unwrap_or_default();
        if cmd.trim().is_empty() {
            return Err("command is required for stdio".to_string());
        }
    } else {
        let url = e.url.clone().unwrap_or_default();
        if url.trim().is_empty() {
            return Err("url is required for http/streamable_http/sse".to_string());
        }
    }
    if codex_home.as_os_str().is_empty() {
        return Err("codex home is empty".to_string());
    }
    // 同机同用户假设：家目录不存在即报错，不静默创建家目录本身。
    match std::fs::metadata(codex_home) {
        Ok(m) => {
            if !m.is_dir() {
                return Err(format!(
                    "codex home is not a directory: {}",
                    codex_home.display()
                ));
            }
        }
        Err(err) => {
            return Err(format!(
                "codex home not accessible ({}): {err}",
                codex_home.display()
            ));
        }
    }
    let toml_path = upstream_toml_path(codex_home);
    let raw = match std::fs::read_to_string(&toml_path) {
        Ok(s) => s,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(err) => {
            return Err(format!(
                "read upstream config failed ({}): {err}",
                toml_path.display()
            ));
        }
    };
    let mut doc = if raw.trim().is_empty() {
        toml_edit::DocumentMut::new()
    } else {
        raw.parse::<toml_edit::DocumentMut>()
            .map_err(|err| format!("parse upstream config failed: {err}"))?
    };
    // 确保 [mcp_servers] 为表。
    {
        let is_table = doc
            .get("mcp_servers")
            .map(|it| it.is_table())
            .unwrap_or(false);
        let is_none = doc.get("mcp_servers").is_none();
        if is_none {
            doc["mcp_servers"] = toml_edit::Item::Table(toml_edit::Table::new());
        } else if !is_table {
            return Err("[mcp_servers] is not a table".to_string());
        }
    }
    // 目标表（不存在即建）。
    let server_item = &mut doc["mcp_servers"][name];
    if server_item.is_none() {
        *server_item = toml_edit::Item::Table(toml_edit::Table::new());
    }
    let Some(tbl) = server_item.as_table_mut() else {
        return Err(format!("upstream server {name} is not a table"));
    };
    // 先清 web-only 与旧 transport 残留，避免上游 `TryFrom` 报 `not supported`。
    for k in [
        "type",
        "headers",
        "timeoutMs",
        "timeout_ms",
        "restartPolicy",
        "restart_policy",
        "maxRestarts",
        "max_restarts",
    ] {
        tbl.remove(k);
    }
    if st == "stdio" {
        for k in [
            "url",
            "http_headers",
            "env_http_headers",
            "http_headers_helper",
            "bearer_token",
            "bearer_token_env_var",
        ] {
            tbl.remove(k);
        }
        let cmd = e.command.clone().unwrap_or_default();
        tbl["command"] = toml_edit::value(cmd.trim().to_string());
        // args：Some 即写（含空数组显式）。
        if let Some(args) = e.args.clone() {
            let mut arr = toml_edit::Array::new();
            for a in args {
                arr.push(a);
            }
            tbl["args"] = toml_edit::Item::Value(toml_edit::Value::Array(arr));
        }
        // env：Some 非空写表，Some 空清键，None 不动。
        if let Some(env) = e.env.clone() {
            if env.is_empty() {
                tbl.remove("env");
            } else {
                let mut t = toml_edit::Table::new();
                let mut keys: Vec<&String> = env.keys().collect();
                keys.sort();
                for k in keys {
                    if let Some(v) = env.get(k) {
                        t[k] = toml_edit::value(v.clone());
                    }
                }
                tbl["env"] = toml_edit::Item::Table(t);
            }
        }
    } else {
        for k in ["command", "args", "env", "env_vars", "cwd"] {
            tbl.remove(k);
        }
        let url = e.url.clone().unwrap_or_default();
        tbl["url"] = toml_edit::value(url.trim().to_string());
        if let Some(h) = e.headers.clone() {
            if h.is_empty() {
                tbl.remove("http_headers");
            } else {
                let mut t = toml_edit::Table::new();
                let mut keys: Vec<&String> = h.keys().collect();
                keys.sort();
                for k in keys {
                    if let Some(v) = h.get(k) {
                        t[k] = toml_edit::value(v.clone());
                    }
                }
                tbl["http_headers"] = toml_edit::Item::Table(t);
            }
        }
    }
    // enabled：有即写（默认 true 也显式写，停用才生效）。
    if let Some(en) = e.enabled {
        tbl["enabled"] = toml_edit::value(en);
    }
    // timeoutMs → startup_timeout_ms；写 ms 即删 sec，避免 sec 优先覆盖。
    if let Some(ms) = e.timeout_ms {
        tbl.remove("startup_timeout_sec");
        tbl["startup_timeout_ms"] = toml_edit::value(ms as i64);
    }
    // tools → enabled_tools；Some 即写（含空=清空）。
    if let Some(tools) = e.tools.clone() {
        let mut arr = toml_edit::Array::new();
        for t in tools {
            arr.push(t);
        }
        tbl["enabled_tools"] = toml_edit::Item::Value(toml_edit::Value::Array(arr));
        // 若旧 `tools` 为数组（历史误写），移除以免与 map 型 `tools` 冲突。
        if let Some(it) = tbl.get("tools") {
            if it.is_array() {
                tbl.remove("tools");
            }
        }
    }
    let text = doc.to_string();
    // 备份（存在才备，失败不阻断）。
    if let Ok(old) = std::fs::read(&toml_path) {
        let bak = toml_path.with_extension("toml.bak");
        let _ = std::fs::write(&bak, old);
    } else if toml_path.exists() {
        let bak = std::path::PathBuf::from(format!("{}.bak", toml_path.display()));
        if let Ok(old) = std::fs::read(&toml_path) {
            let _ = std::fs::write(&bak, old);
        }
    }
    if let Some(parent) = toml_path.parent() {
        if let Err(err) = std::fs::create_dir_all(parent) {
            return Err(format!("create upstream dir failed: {err}"));
        }
    }
    // 原子写 tmp+rename。
    let tmp = toml_path.with_extension("toml.tmp");
    if let Err(err) = std::fs::write(&tmp, text.as_bytes()) {
        return Err(format!("write upstream tmp failed: {err}"));
    }
    if let Err(err) = std::fs::rename(&tmp, &toml_path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("rename upstream config failed: {err}"));
    }
    Ok(toml_path.display().to_string())
}

/// 从上游 TOML 删除单条（不存在视为成功；删空后保留 `[mcp_servers]` 空表）。
pub fn delete_entry_from_upstream(
    codex_home: &std::path::Path,
    name: &str,
) -> Result<String, String> {
    let name = name.trim();
    if !is_valid_sync_name(name) {
        return Err("invalid server name".to_string());
    }
    let toml_path = upstream_toml_path(codex_home);
    let raw = match std::fs::read_to_string(&toml_path) {
        Ok(s) => s,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(toml_path.display().to_string());
        }
        Err(err) => {
            return Err(format!(
                "read upstream config failed ({}): {err}",
                toml_path.display()
            ));
        }
    };
    if raw.trim().is_empty() {
        return Ok(toml_path.display().to_string());
    }
    let mut doc = raw
        .parse::<toml_edit::DocumentMut>()
        .map_err(|err| format!("parse upstream config failed: {err}"))?;
    let has_table = doc
        .get("mcp_servers")
        .map(|it| it.is_table())
        .unwrap_or(false);
    if !has_table {
        return Ok(toml_path.display().to_string());
    }
    // 借用结束后即写回，避免跨 await 持锁（本函数同步，无 await）。
    let removed = {
        let Some(mcp) = doc["mcp_servers"].as_table_mut() else {
            return Ok(toml_path.display().to_string());
        };
        mcp.remove(name).is_some()
    };
    if !removed {
        return Ok(toml_path.display().to_string());
    }
    let text = doc.to_string();
    if let Ok(old) = std::fs::read(&toml_path) {
        let bak = toml_path.with_extension("toml.bak");
        let _ = std::fs::write(&bak, old);
    }
    let tmp = toml_path.with_extension("toml.tmp");
    if let Err(err) = std::fs::write(&tmp, text.as_bytes()) {
        return Err(format!("write upstream tmp failed: {err}"));
    }
    if let Err(err) = std::fs::rename(&tmp, &toml_path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("rename upstream config failed: {err}"));
    }
    Ok(toml_path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sync_entry(server_type: &str, url: Option<&str>, command: Option<&str>) -> McpSyncEntry {
        McpSyncEntry {
            server_type: server_type.to_string(),
            url: url.map(|s| s.to_string()),
            headers: None,
            command: command.map(|s| s.to_string()),
            args: None,
            env: None,
            enabled: Some(true),
            tools: None,
            timeout_ms: None,
        }
    }

    #[test]
    fn sync_stdio_and_http_roundtrip() {
        let dir = tempfile::tempdir().expect("tmp");
        let home = dir.path();
        let e = sync_entry("stdio", None, Some("npx"));
        let p = sync_entry_to_upstream(home, "demo-stdio", &e).expect("sync stdio");
        assert!(std::path::Path::new(&p).exists());
        let text = std::fs::read_to_string(&p).expect("read toml");
        assert!(text.contains("[mcp_servers.demo-stdio]"));
        assert!(text.contains("command"));
        let e2 = McpSyncEntry {
            server_type: "streamable_http".to_string(),
            url: Some("https://example.com/mcp".to_string()),
            headers: Some(HashMap::from([("X-K".to_string(), "v".to_string())])),
            enabled: Some(true),
            timeout_ms: Some(15000),
            tools: Some(vec!["a".to_string()]),
            ..Default::default()
        };
        sync_entry_to_upstream(home, "demo-http", &e2).expect("sync http");
        let text2 = std::fs::read_to_string(&p).expect("read toml2");
        assert!(text2.contains("[mcp_servers.demo-http]"));
        assert!(text2.contains("https://example.com/mcp"));
        assert!(text2.contains("enabled_tools"));
        delete_entry_from_upstream(home, "demo-stdio").expect("delete");
        let text3 = std::fs::read_to_string(&p).expect("read toml3");
        assert!(!text3.contains("demo-stdio"));
        assert!(text3.contains("demo-http"));
    }
}
