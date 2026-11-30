//! 内部鉴权拉取：`GET /internal/gildata/token`。
//!
//! - 仅同机调用：服务只绑 `127.0.0.1`，天然 loopback 隔离；
//! - 可选口令：配了 `--internal-token` / `$CODEX_INTERNAL_TOKEN` 则必须带
//!   `x-internal-token` 头一致，否则 401/403；未配则直接放行（靠绑定隔离）；
//! - 真相源是内存 `AppState.gildata_session`（前端登录即写），不读文件；
//! - 同时下发 `baseUrl` / `frontBaseUrl`（本 server 的上游基址），让调用方（JY 原生工具
//!   跑在 app-server 进程里）用与签发 token 同一个网关，避免 env 缺省回退生产导致 401；
//! - 不进 `/api/*`，不受 `AuthConfig.check` 影响，不向前端暴露。

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};

use crate::infra::state::AppState;

fn internal_token_ok(state: &AppState, headers: &HeaderMap) -> bool {
    let Some(expected) = state.internal_token.as_deref() else {
        return true;
    };
    let got = headers
        .get("x-internal-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if got.len() != expected.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in got.bytes().zip(expected.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub async fn internal_gildata_token(State(s): State<AppState>, headers: HeaderMap) -> Response {
    if !internal_token_ok(&s, &headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"ok": false, "error": "unauthorized"})),
        )
            .into_response();
    }
    let session = s.gildata_session.read().await.clone();
    let Some(session) = session else {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"ok": false, "error": "no session"})),
        )
            .into_response();
    };
    // 基址与 token 同源下发：token 是本 server 对 `gildata_base` 登录得来的，调用方（JY 原生工具
    // 跑在 app-server 进程里，env 可能缺 GILDATA_BASE_URL 而回退生产）必须用同一网关，
    // 否则 test 登录态打生产必 `401 无效的token`。baseUrl/frontBaseUrl 为 null 表示未配置。
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "token": session.token,
            "userId": session.user_id,
            "tenantId": session.tenant_id,
            "baseUrl": s.gildata_base,
            "frontBaseUrl": s.gildata_origin,
        })),
    )
        .into_response()
}
