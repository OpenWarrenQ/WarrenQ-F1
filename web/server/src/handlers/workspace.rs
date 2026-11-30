//! 工作区小表：`GET/POST /api/workspaces`、`DELETE /api/workspaces/{id}`。

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};

use crate::infra::state::AppState;
use crate::store::{CreateError, CreateWorkspace};

/// `GET /api/workspaces`。
pub async fn list_workspaces(State(s): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    Json(s.store.list().await).into_response()
}

/// `POST /api/workspaces`。
pub async fn create_workspace(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateWorkspace>,
) -> impl IntoResponse {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    match s.store.create(req).await {
        Ok(item) => (StatusCode::CREATED, Json(item)).into_response(),
        Err(CreateError::BadRequest(e)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": e})),
        )
            .into_response(),
        Err(CreateError::Conflict(e)) => {
            (StatusCode::CONFLICT, Json(serde_json::json!({"error": e}))).into_response()
        }
    }
}

/// `DELETE /api/workspaces/{id}`。
pub async fn delete_workspace(
    State(s): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if s.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "unauthorized"})),
        )
            .into_response();
    }
    if s.store.delete(&id).await {
        StatusCode::NO_CONTENT.into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "workspace not found"})),
        )
            .into_response()
    }
}
