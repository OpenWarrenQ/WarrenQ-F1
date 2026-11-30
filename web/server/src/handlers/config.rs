//! 配置发现：`GET /api/config`，前端发现上游与同源 RPC 路径。

use axum::{extract::State, response::IntoResponse, Json};

use crate::infra::state::AppState;

/// `GET /api/config`：前端发现上游与同源 RPC 路径。
pub async fn api_config(State(s): State<AppState>) -> impl IntoResponse {
    Json(serde_json::json!({
        "upstreamWs": s.upstream_ws,
        // 浏览器-facing app-server endpoint (same origin, no CORS/Origin issues).
        "rpcPath": "/rpc",
        // gildata 前端 origin（充值页域名判断用；null=未配置，前端回退当前 origin 猜测）。
        "gildataFrontBase": s.gildata_origin,
    }))
}
