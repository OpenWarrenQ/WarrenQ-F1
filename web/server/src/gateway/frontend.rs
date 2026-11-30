//! 前端分发：prod 托管 `dist/`，dev 反向代理到 Vite。
//!
//! - prod：`ServeDir(dist)` + SPA fallback `index.html`（行为与旧版一致）。
//! - dev：除 `/api/*`、`/rpc`、`/healthz`、`/readyz`、`/api/config` 外全部 HTTP
//!   代理到 Vite dev；HMR 走独立的 `GET /__vite_hmr` WS 代理（见 `vite_hmr_proxy`），
//!   浏览器只开 `:21956` 一个地址，保存即 HMR 生效，无需 `build`。

use axum::{
    body::Body,
    extract::{Request, State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};

use crate::gateway::proxy::{proxy_ws, vite_ws_url};
use crate::infra::state::AppState;

/// dev 下 `GET /__vite_hmr`：HMR 专线 WS，代理到 Vite dev。
/// 前端只连同源 `:21956/__vite_hmr`，本服务去掉 `Origin` 后再连 Vite。
pub async fn vite_hmr_proxy(State(s): State<AppState>, ws: WebSocketUpgrade) -> impl IntoResponse {
    // 保留 path+query（Vite 客户端可能带 token 参数）。
    let target = vite_ws_url(&s.vite_url, "/__vite_hmr");
    ws.on_upgrade(move |client| async move {
        if let Err(err) = proxy_ws(client, &target).await {
            tracing::warn!("vite hmr proxy to {target} ended: {err}");
        }
    })
}

/// dev 下前端 HTTP 回退代理：把方法/路径/头/body 原样转给 Vite。
pub async fn dev_http_proxy(State(s): State<AppState>, req: Request) -> Response {
    let (mut parts, body) = req.into_parts();
    let path_q = parts
        .uri
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());
    let target = format!("{}{}", s.vite_url.trim_end_matches('/'), path_q);

    let body_bytes = match axum::body::to_bytes(body, 10 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => {
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "read dev request body failed"})),
            )
                .into_response()
                .into_response();
        }
    };

    let method = match reqwest::Method::from_bytes(parts.method.as_str().as_bytes()) {
        Ok(m) => m,
        Err(_) => {
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({"error": "unsupported method"})),
            )
                .into_response()
                .into_response();
        }
    };

    let mut builder = s.http_client.request(method, &target);
    for (name, value) in parts.headers.iter() {
        if name == axum::http::header::HOST {
            continue;
        }
        if let (Ok(n), Ok(v)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            builder = builder.header(n, v);
        }
    }
    // 透传客户端 IP（后续做限流/审计用）。
    if parts.headers.get("x-forwarded-for").is_none() {
        builder = builder.header("x-forwarded-for", "127.0.0.1");
    }
    parts.headers.remove(axum::http::header::HOST);

    let upstream = match builder.body(body_bytes.to_vec()).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("dev proxy to {target} failed: {e}");
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({
                    "error": "vite dev unreachable; run with --dev (auto-spawn) or start `pnpm --dir ../ui dev` manually"
                })),
            )
                .into_response()
                .into_response();
        }
    };

    let status = upstream.status().as_u16();
    let mut resp_headers = HeaderMap::new();
    for (name, value) in upstream.headers().iter() {
        let Ok(n) = name.as_str().parse::<axum::http::HeaderName>() else {
            continue;
        };
        let Ok(v) = axum::http::HeaderValue::from_bytes(value.as_bytes()) else {
            continue;
        };
        resp_headers.insert(n, v);
    }
    let bytes = match upstream.bytes().await {
        Ok(b) => b,
        Err(_) => {
            return (StatusCode::BAD_GATEWAY, "read vite response failed").into_response();
        }
    };
    let status_code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut resp = Response::new(Body::from(bytes.to_vec()));
    *resp.status_mut() = status_code;
    *resp.headers_mut() = resp_headers;
    resp
}

/// prod 静态托管时的入口页缓存控制：`/` 与 `/index.html` 回 `Cache-Control: no-cache`。
///
/// 背景：`ServeDir` 只发 `Last-Modified`，不带 `Cache-Control`/`ETag`，Chromium（含
/// WebView2）按启发式规则把 `index.html` 长期缓存在磁盘。prod 发了新版本后前端
/// 仍引旧 `index-<hash>.js`；更糟的是 dev（Vite 代理）与 prod 共用 `:21956`，先跑过
/// prod 再起 dev 时窗口里就一直是旧打包产物。入口 HTML 一律不缓存即可根治；
/// 带 hash 的 `/assets/*` 保持默认可长缓存（内容变则文件名变）。
pub async fn index_no_cache(req: Request, next: axum::middleware::Next) -> Response {
    let path = req.uri().path().to_string();
    let is_entry = path == "/" || path.ends_with("/index.html");
    let mut resp = next.run(req).await;
    if is_entry
        && !resp
            .headers()
            .contains_key(axum::http::header::CACHE_CONTROL)
    {
        resp.headers_mut().insert(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("no-cache"),
        );
    }
    resp
}
