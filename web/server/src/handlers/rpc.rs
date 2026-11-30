//! RPC 透传：`GET /rpc`，浏览器同源升级后对泵到上游 app-server。

use axum::{
    extract::{State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};

use crate::gateway::proxy::proxy_app_server_ws;
use crate::infra::state::AppState;

/// `GET /rpc`：浏览器同源升级，本服务与上游建直连 WS（不带 `Origin`）再对泵。
pub async fn rpc_proxy_handler(
    State(s): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    let upstream = s.upstream_ws.clone();
    let approvals = s.cron_approvals.clone();
    ws.on_upgrade(move |client| async move {
        if let Err(err) = proxy_app_server_ws(client, &upstream, approvals).await {
            tracing::warn!("rpc proxy to {upstream} ended: {err}");
        }
    })
}
