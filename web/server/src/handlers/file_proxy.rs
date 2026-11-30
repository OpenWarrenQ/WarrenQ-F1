//! 前缀转发：`GET/HEAD /{prefix}/{*rest}` → 规则目标同路径。
//!
//! 前端（Markdown 图片、附件链接）直接用同源 `/group1/...` 访问 FastDFS，
//! 默认规则把 `group1` 转发到 `GILDATA_BASE_URL` / `GILDATA_FRONT_BASE_URL` 的 origin
//!（如 `https://test.webhome.in.gildata.com`），路径与 query 原样保留。
//! 更多前缀（含独立目标）用 `CODEX_WEB_PROXY_TARGETS` / `--proxy-target` 配置。
//!
//! 与 `/api/upstream/*` 的区别：
//! - 不鉴权：`<img>` / `<a>` 无法携带 `Authorization`，与静态资源同口径放行；
//! - 只读：路由只注册 GET（axum `get` 同时响应 HEAD）；
//! - 流式：响应体边收边转，大文件/视频不整包进内存；`Range` 等头原样透传。
//!
//! 规则未配置目标时回 502，服务照常启动。

use std::time::{Duration, Instant};

use axum::{
    body::Body,
    extract::{Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};

use crate::infra::{config::ProxyRule, state::AppState};

/// 上游请求超时（图片/附件场景；流式 body 读取同样受此超时约束）。
const UPSTREAM_TIMEOUT_SECS: u64 = 60;

/// `GET/HEAD /{prefix}/{*rest}`：按首段匹配规则，路径与 query 原样转发。
pub async fn file_proxy(State(s): State<AppState>, req: Request) -> Response {
    let io_enabled = s.io_log_enabled;
    let io_started = Instant::now();
    let (parts, _body) = req.into_parts();
    let path_q = parts
        .uri
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let io_local = path_q.to_string();
    let io_method = parts.method.as_str().to_string();
    let io_req_headers = crate::infra::io_log::redacted_headers(&parts.headers);
    if has_parent_segment(path_q) {
        crate::infra::io_log::log_request(
            io_enabled,
            &io_method,
            &io_local,
            None,
            Some(400),
            io_req_headers,
            serde_json::Value::Null,
            serde_json::Value::Null,
            io_started.elapsed().as_millis(),
            Some("bad proxy path".to_string()),
        );
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(serde_json::json!({"error": "bad proxy path"})),
        )
            .into_response();
    }

    let Some(rule) = find_rule(&s.proxy_rules, path_q) else {
        crate::infra::io_log::log_request(
            io_enabled,
            &io_method,
            &io_local,
            None,
            Some(404),
            io_req_headers,
            serde_json::Value::Null,
            serde_json::Value::Null,
            io_started.elapsed().as_millis(),
            Some("no proxy rule for path".to_string()),
        );
        return (
            StatusCode::NOT_FOUND,
            axum::Json(serde_json::json!({"error": "no proxy rule for path"})),
        )
            .into_response();
    };
    let Some(target_base) = rule.target.as_deref() else {
        crate::infra::io_log::log_request(
            io_enabled,
            &io_method,
            &io_local,
            None,
            Some(502),
            io_req_headers,
            serde_json::Value::Null,
            serde_json::Value::Null,
            io_started.elapsed().as_millis(),
            Some(format!("proxy target not configured for /{}", rule.prefix)),
        );
        return (
            StatusCode::BAD_GATEWAY,
            axum::Json(serde_json::json!({
                "error": format!("proxy target not configured for /{}", rule.prefix)
            })),
        )
            .into_response();
    };
    let target = format!("{}{}", target_base.trim_end_matches('/'), path_q);

    let Ok(method) = reqwest::Method::from_bytes(parts.method.as_str().as_bytes()) else {
        return (
            StatusCode::BAD_GATEWAY,
            axum::Json(serde_json::json!({"error": "unsupported method"})),
        )
            .into_response();
    };
    if method != reqwest::Method::GET && method != reqwest::Method::HEAD {
        crate::infra::io_log::log_request(
            io_enabled,
            &io_method,
            &io_local,
            Some(target.clone()),
            Some(405),
            io_req_headers,
            serde_json::Value::Null,
            serde_json::Value::Null,
            io_started.elapsed().as_millis(),
            Some("method not allowed".to_string()),
        );
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            axum::Json(serde_json::json!({"error": "method not allowed"})),
        )
            .into_response();
    }
    // Unified IO log: streaming file body only logs start/end/error, never chunks.
    crate::infra::io_log::log_stream_start(
        io_enabled,
        &io_method,
        &io_local,
        Some(target.clone()),
        io_req_headers.clone(),
        serde_json::Value::Null,
        Some(serde_json::json!({"stream": true})),
    );

    let mut builder = s
        .http_client
        .request(method, &target)
        .timeout(Duration::from_secs(UPSTREAM_TIMEOUT_SECS));
    for (name, value) in parts.headers.iter() {
        // Host 由 reqwest 按目标地址重写；逐跳头不能跨连接透传。
        if name == axum::http::header::HOST || is_hop_by_hop(name.as_str()) {
            continue;
        }
        if let (Ok(n), Ok(v)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            builder = builder.header(n, v);
        }
    }

    let upstream = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("file proxy to {target} failed: {e}");
            crate::infra::io_log::log_stream_error(
                io_enabled,
                &io_method,
                &io_local,
                Some(target.clone()),
                io_started.elapsed().as_millis(),
                format!("upstream request failed: {e}"),
                None,
            );
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "upstream request failed"})),
            )
                .into_response();
        }
    };

    let status = upstream.status();
    crate::infra::io_log::log_stream_end(
        io_enabled,
        &io_method,
        &io_local,
        Some(target.clone()),
        Some(status.as_u16()),
        io_started.elapsed().as_millis(),
        Some(serde_json::json!({"stream": true})),
    );
    // 响应头整包复制（保留 Content-Length / ETag / Cache-Control / Range 相关头），
    // 再剥离逐跳头，让 hyper 按流式 body 自行决定分帧。
    let mut resp_headers = upstream.headers().clone();
    for name in HOP_BY_HOP {
        resp_headers.remove(name);
    }

    let body = Body::from_stream(upstream.bytes_stream());
    let mut resp = Response::new(body);
    *resp.status_mut() = status;
    *resp.headers_mut() = resp_headers;
    resp
}

/// RFC 2616 逐跳头（连接级语义，代理时不得透传）。
const HOP_BY_HOP: [&str; 8] = [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

fn is_hop_by_hop(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    HOP_BY_HOP.contains(&lower.as_str())
}

/// 按路径首段匹配代理规则（路由已按前缀挂载，这里用于取目标）。
fn find_rule<'a>(rules: &'a [ProxyRule], path_q: &str) -> Option<&'a ProxyRule> {
    let first = path_q
        .trim_start_matches('/')
        .split('/')
        .next()
        .unwrap_or("");
    rules.iter().find(|r| r.prefix == first)
}

/// 拒绝路径穿越（含百分号编码的 `..`）。
fn has_parent_segment(path_q: &str) -> bool {
    let lower = path_q.to_ascii_lowercase();
    lower.contains("..") || lower.contains("%2e%2e")
}

#[cfg(test)]
mod tests {
    use super::{find_rule, has_parent_segment};
    use crate::infra::config::ProxyRule;

    fn rule(prefix: &str, target: &str) -> ProxyRule {
        ProxyRule {
            prefix: prefix.to_string(),
            target: Some(target.to_string()),
        }
    }

    #[test]
    fn finds_rule_by_first_segment() {
        let rules = vec![
            rule("group1", "http://a:8082"),
            rule("group2", "http://b:8082"),
        ];
        assert_eq!(
            find_rule(&rules, "/group2/M00/a.png").map(|r| r.target.as_deref()),
            Some(Some("http://b:8082"))
        );
        assert!(find_rule(&rules, "/group3/M00/a.png").is_none());
    }

    #[test]
    fn rejects_parent_segments() {
        assert!(has_parent_segment("/group1/../secret"));
        assert!(has_parent_segment("/group1/%2e%2e/secret"));
        assert!(has_parent_segment("/group1/%2E%2E/secret"));
    }

    #[test]
    fn allows_normal_fastdfs_paths() {
        assert!(!has_parent_segment(
            "/group1/M00/4B/0C/CmoZQWpz6JuAaeYnAACQIYz-bUY384.png"
        ));
        assert!(!has_parent_segment("/group1/M00/a.png?v=1"));
    }
}
