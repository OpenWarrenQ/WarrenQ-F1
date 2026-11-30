//! 统一鉴权拉取：codex-rs 需要 WarrenQ token 时从 web-server 内存拉取，不走文件。
//!
//! - 服务端真相源：`web/server` 内存 `gildata_session`（前端登录即写）；
//! - 拉取口：`GET {base}/internal/gildata/token`（只绑 `127.0.0.1`，天然同机隔离）；
//! - 可选口令：`CODEX_INTERNAL_TOKEN` / `internal_token`，有则带 `x-internal-token`；
//! - 基址：`CODEX_WEB_SERVER_URL` 优先，否则 `http://127.0.0.1:{PORT|21956}`；
//! - 同源基址：响应里的 `baseUrl` / `frontBaseUrl` 是签发 token 时用的上游基址，
//!   调用方（如 JY 工具）据此发请求，避免自己 env 缺省回退生产导致 `401 无效的token`；
//! - best-effort：2s 超时，失败回 `None`，调用方按缺 token 报错，不抛。

use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebAuthSession {
    pub token: String,
    pub user_id: String,
    pub tenant_id: String,
    /// 签发 token 的上游基址（`GILDATA_BASE_URL`，含 `/cloudtest` 之类前缀）。
    /// `None` = web-server 未配置或旧版响应，调用方自行回退。
    pub base_url: Option<String>,
    /// 上游前端 origin（terminalWQ / 日历族用）。
    pub front_base_url: Option<String>,
}

fn internal_base_url() -> String {
    if let Ok(v) = std::env::var("CODEX_WEB_SERVER_URL") {
        let v = v.trim().trim_end_matches('/').to_string();
        if !v.is_empty() {
            return v;
        }
    }
    let port = std::env::var("PORT")
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .unwrap_or(21956);
    format!("http://127.0.0.1:{port}")
}

fn internal_token() -> Option<String> {
    std::env::var("CODEX_INTERNAL_TOKEN")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// 同步拉取（阻塞 2s 内）：成功回 `Some(session)`，失败回 `None`。
/// 用标准库 http 做最小 GET，避免引入 reqwest/tokio，保持 utils 层零重依赖。
pub fn fetch_gildata_session() -> Option<WebAuthSession> {
    fetch_gildata_session_from(&format!("{}/internal/gildata/token", internal_base_url()))
}

fn fetch_gildata_session_from(url: &str) -> Option<WebAuthSession> {
    let without_scheme = url.strip_prefix("http://").unwrap_or(url);
    let (host_port, _) = without_scheme.split_once('/').unwrap_or((without_scheme, ""));
    let (host, port) = host_port.split_once(':').map_or((host_port, 80), |(h, p)| {
        (h, p.parse::<u16>().unwrap_or(80))
    });
    if host != "127.0.0.1" && host != "localhost" {
        return None;
    }
    let path = "/internal/gildata/token";
    let mut stream = std::net::TcpStream::connect((host, port)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let mut request = format!(
        "GET {path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\nAccept: application/json\r\n"
    );
    if let Some(secret) = internal_token() {
        request.push_str(&format!("x-internal-token: {secret}\r\n"));
    }
    request.push_str("\r\n");
    use std::io::Write;
    stream.write_all(request.as_bytes()).ok()?;
    use std::io::Read;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).ok()?;
    let text = String::from_utf8_lossy(&raw);
    let body = text.rsplit("\r\n\r\n").next().unwrap_or("");
    parse_session_body(body)
}

fn parse_session_body(body: &str) -> Option<WebAuthSession> {
    let v: serde_json::Value = serde_json::from_str(body.trim()).ok()?;
    if v.get("ok").and_then(serde_json::Value::as_bool) != Some(true) {
        return None;
    }
    let token = v.get("token").and_then(|t| t.as_str()).unwrap_or("").trim();
    if token.is_empty() {
        return None;
    }
    Some(WebAuthSession {
        token: token.to_string(),
        user_id: v.get("userId").and_then(|t| t.as_str()).unwrap_or("").to_string(),
        tenant_id: v.get("tenantId").and_then(|t| t.as_str()).unwrap_or("").to_string(),
        base_url: json_non_empty_str(&v, "baseUrl"),
        front_base_url: json_non_empty_str(&v, "frontBaseUrl"),
    })
}

/// 取非空字符串字段（`null` / 缺失 / 空白都回 `None`）。
fn json_non_empty_str(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::parse_session_body;
    use pretty_assertions::assert_eq;

    #[test]
    fn parses_ok_session_and_rejects_not_ok() {
        let ok = parse_session_body(
            r#"{"ok":true,"token":"abc","userId":"u1","tenantId":"t1","baseUrl":"https://test.example/cloudtest","frontBaseUrl":"https://test.example"}"#,
        );
        assert_eq!(
            ok,
            Some(super::WebAuthSession {
                token: "abc".to_string(),
                user_id: "u1".to_string(),
                tenant_id: "t1".to_string(),
                base_url: Some("https://test.example/cloudtest".to_string()),
                front_base_url: Some("https://test.example".to_string()),
            })
        );
        assert_eq!(parse_session_body(r#"{"ok":false}"#), None);
        assert_eq!(parse_session_body("not json"), None);
    }

    /// 旧版 web-server 不带基址字段 / 字段为 null 时按 `None` 处理，调用方自行回退 env。
    #[test]
    fn missing_or_null_base_url_parses_to_none() {
        let legacy = parse_session_body(r#"{"ok":true,"token":"abc","userId":"u1","tenantId":"t1"}"#);
        assert_eq!(
            legacy,
            Some(super::WebAuthSession {
                token: "abc".to_string(),
                user_id: "u1".to_string(),
                tenant_id: "t1".to_string(),
                base_url: None,
                front_base_url: None,
            })
        );
        let nulls = parse_session_body(
            r#"{"ok":true,"token":"abc","userId":"u1","tenantId":"t1","baseUrl":null,"frontBaseUrl":"  "}"#,
        );
        let nulls = nulls.unwrap_or_else(|| super::WebAuthSession {
            token: String::new(),
            user_id: String::new(),
            tenant_id: String::new(),
            base_url: None,
            front_base_url: None,
        });
        assert_eq!(nulls.base_url, None);
        assert_eq!(nulls.front_base_url, None);
    }

    #[test]
    fn refuses_non_loopback_host() {
        assert_eq!(super::fetch_gildata_session_from("http://10.0.0.1/internal/gildata/token"), None);
    }
}
