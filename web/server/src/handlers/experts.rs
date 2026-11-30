//! 专家生产级 HTTP：本地目录源优先、云端合并、安装注册闭环。
//! - `GET /api/experts/categories`：本地 + 远端 `typeList` 合并去重（远端需鉴权+基址，否则仅本地）。
//! - `GET /api/experts/list?cwd=&expertTypeId=&expertName=`：本地过滤 + 远端 `list` 合并（`id` 去重，本地优先）。
//! - `POST /api/experts/summon{expertId,cwd!,disabledSkills?}`：`cwd` 必传已登记；`disabledSkills` 来自 Codex `skills/list enabled==false`。
//! - `POST /api/experts/markSummoned`：写近期（`useTime` 降序 ≤5，原子写）。
//! - `GET /api/experts/agentsMd?slug=`：回 `AGENTS.md` 全文（首轮注入用，前端缓存）。
//! - `POST /api/experts/install{expertSlug,expertVersion?,force?}`：云端 `download/bySlug` → zip 三重门 → 原子替换 → 注册表。
//! - `POST /api/experts/uninstall{slug}` / `POST /api/experts/enable{slug,enabled}`：生产级启用开关 + 可恢复删除。
//!
//! 只允许已登记工作区 `cwd`（复用 `WorkspaceStore` 小表），避免任意路径读盘。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::experts::types::SkillMatchStatus;
use crate::experts::{
    bearer_of, download_by_slug, fetch_categories, fetch_list, fetch_summon_skills,
    install_package, match_skills, normalize_disabled, validate_slug, LocalExpertRecord,
};
use crate::infra::state::AppState;

#[derive(Debug)]
enum ExpertError {
    BadRequest(String),
    Forbidden(String),
    NotFound(String),
    Cloud(u16, String),
    Internal(String),
}

impl ExpertError {
    fn status(&self) -> StatusCode {
        match self {
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::Cloud(code, _) => StatusCode::from_u16(*code).unwrap_or(StatusCode::BAD_GATEWAY),
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
    fn message(&self) -> String {
        match self {
            Self::BadRequest(m)
            | Self::Forbidden(m)
            | Self::NotFound(m)
            | Self::Cloud(_, m)
            | Self::Internal(m) => m.clone(),
        }
    }
}

impl std::fmt::Display for ExpertError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message())
    }
}

impl std::error::Error for ExpertError {}

fn error_response(err: ExpertError) -> Response {
    (
        err.status(),
        Json(serde_json::json!({ "error": err.message() })),
    )
        .into_response()
}

fn unauthorized() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(serde_json::json!({ "error": "unauthorized" })),
    )
        .into_response()
}

/// 内存会话兜底：调用方缺 `authorization` 时读 `AppState.gildata_session` 注入 `Bearer`。
/// 与 `handlers/gildata.rs` 通用转发同口径，专家通道不再静默降级为纯本地。
async fn memory_bearer(state: &AppState) -> Option<String> {
    let guard = state.gildata_session.read().await;
    let session = guard.as_ref()?;
    let token = session.token.trim().to_string();
    if token.is_empty() {
        return None;
    }
    Some(format!("Bearer {token}"))
}

/// 请求头优先，缺头时用内存会话兜底。
async fn auth_of(state: &AppState, headers: &HeaderMap) -> Option<String> {
    if let Some(v) = bearer_of(headers) {
        return Some(v);
    }
    memory_bearer(state).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertListParams {
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub expert_type_id: Option<String>,
    #[serde(default)]
    pub expert_name: Option<String>,
    /// 只返本地已安装且启用（输入框下拉用；为真时跳过云端合并）。
    #[serde(default)]
    pub installed_only: Option<bool>,
    /// `installed_only` 别名（兼容调用方 `localOnly` 口径）。
    #[serde(default)]
    pub local_only: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummonParams {
    pub expert_id: String,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub disabled_skills: Option<Vec<String>>,
    /// 召唤准备只以本地专家包为准，并允许修复技能卸载引发的停用。
    #[serde(default)]
    pub prepare: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkSummonedParams {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub picture_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsMdParams {
    pub slug: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallParams {
    pub expert_slug: String,
    #[serde(default)]
    pub expert_version: Option<String>,
    #[serde(default)]
    pub force: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallParams {
    pub slug: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnableParams {
    pub slug: String,
    pub enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentsMdResponse {
    slug: String,
    agents_md: String,
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 已登记工作区校验（`summon/install` 必传；`list` 可选但传了必校验）。
async fn resolve_registered_cwd(state: &AppState, raw: &str) -> Result<PathBuf, ExpertError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(ExpertError::BadRequest("cwd is required".to_string()));
    }
    let requested = PathBuf::from(raw);
    if !requested.is_absolute() {
        return Err(ExpertError::BadRequest(
            "cwd must be an absolute path".to_string(),
        ));
    }
    for ws in state.store.list().await {
        if ws.cwd == raw || same_path(Path::new(&ws.cwd), &requested) {
            let p = PathBuf::from(&ws.cwd);
            if p.is_dir() {
                return Ok(p);
            }
        }
    }
    Err(ExpertError::Forbidden(
        "cwd is not a registered workspace".to_string(),
    ))
}

async fn resolve_optional_cwd(
    state: &AppState,
    raw: Option<&str>,
) -> Result<Option<PathBuf>, ExpertError> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    Ok(Some(resolve_registered_cwd(state, raw).await?))
}

fn same_path(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    matches!(
        (
            std::fs::canonicalize(left),
            std::fs::canonicalize(right)
        ),
        (Ok(l), Ok(r)) if l == r
    )
}

/// `GET /api/experts/categories`：本地 + 云端合并（云端失败不挡本地）。
pub async fn list_expert_categories(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    let mut map: HashMap<String, String> = HashMap::new();
    for c in store.list_categories() {
        map.entry(c.id.clone()).or_insert(c.type_name);
    }
    // 云端合并：请求头优先、缺头时内存会话兜底；失败静默（本地可用）。
    let auth = auth_of(&state, &headers).await;
    if auth.is_some() {
        match fetch_categories(&state.http_client, &state.gildata_base, auth).await {
            Ok(cloud) => {
                for c in cloud {
                    map.entry(c.id.clone()).or_insert(c.type_name);
                }
            }
            Err(e) => {
                tracing::warn!("experts cloud categories failed: {e}");
            }
        }
    }
    let mut out: Vec<crate::experts::types::ExpertCategory> = map
        .into_iter()
        .map(|(id, type_name)| crate::experts::types::ExpertCategory { id, type_name })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Json(out).into_response()
}

/// `GET /api/experts/list`。
pub async fn list_experts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<ExpertListParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    if resolve_optional_cwd(&state, params.cwd.as_deref())
        .await
        .is_err()
    {
        return error_response(ExpertError::Forbidden(
            "cwd is not a registered workspace".to_string(),
        ));
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    let type_filter = params
        .expert_type_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let name_filter = params
        .expert_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let installed_only =
        params.installed_only.unwrap_or(false) || params.local_only.unwrap_or(false);
    let mut out = if installed_only {
        store.list_enabled_local().await
    } else {
        store.list_local()
    };
    // 云端合并（本地优先，`id` 去重；请求头缺失时内存兜底；`installedOnly` 跳过）。
    let auth = auth_of(&state, &headers).await;
    if !installed_only && auth.is_some() {
        match fetch_list(
            &state.http_client,
            &state.gildata_base,
            auth,
            params.expert_name.clone(),
            params.expert_type_id.clone(),
        )
        .await
        {
            Ok(cloud) => {
                let mut seen: HashSet<String> = out.iter().map(|e| e.id.clone()).collect();
                for e in cloud {
                    if seen.contains(&e.id) {
                        continue;
                    }
                    seen.insert(e.id.clone());
                    out.push(e);
                }
                out.sort_by(|a, b| a.expert_name.cmp(&b.expert_name));
            }
            Err(e) => {
                tracing::warn!("experts cloud list failed: {e}");
            }
        }
    }
    if let Some(t) = type_filter {
        out.retain(|e| e.expert_type_id == t);
    }
    if let Some(q) = name_filter {
        out.retain(|e| {
            e.expert_name.to_ascii_lowercase().contains(&q)
                || e.expert_desc.to_ascii_lowercase().contains(&q)
                || e.expert_slug.to_ascii_lowercase().contains(&q)
        });
    }
    Json(out).into_response()
}

/// `GET /api/experts/recent`。
pub async fn list_recent_experts(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    Json(store.list_recent().await).into_response()
}

/// `POST /api/experts/summon`（生产级：`cwd` 必传 + `disabledSkills` 真三态 + 注册表禁用 403）。
pub async fn summon_expert(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(params): Json<SummonParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let expert_id = params.expert_id.trim().to_string();
    if expert_id.is_empty() {
        return error_response(ExpertError::BadRequest("expertId is required".to_string()));
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    let cwd_raw = params.cwd.as_deref().unwrap_or("").trim();
    if cwd_raw.is_empty() {
        return error_response(ExpertError::BadRequest(
            "cwd is required (请选择工作区)".to_string(),
        ));
    }
    let cwd = match resolve_registered_cwd(&state, cwd_raw).await {
        Ok(v) => v,
        Err(e) => return error_response(e),
    };
    let disabled = normalize_disabled(params.disabled_skills);
    // 本地命中优先。
    if let Some(expert) = store.get_local(&expert_id) {
        let skills = match_skills(&cwd, &state.codex_home, &expert.required_skills, &disabled);
        let enabled = if params.prepare {
            let needs_skills = skills
                .iter()
                .any(|skill| skill.status != SkillMatchStatus::Installed);
            match store
                .prepare_summon(&expert.expert_slug, needs_skills)
                .await
            {
                Ok(enabled) => enabled,
                Err(error) => return error_response(ExpertError::Internal(error)),
            }
        } else {
            store.is_enabled(&expert.expert_slug).await
        };
        if !enabled {
            return error_response(ExpertError::Forbidden(format!(
                "专家已禁用: {}",
                expert.expert_slug
            )));
        }
        return Json(skills).into_response();
    }
    // 本地缺失 → 云端 `summon` 取 `skills[]` 后本地判（需鉴权，否则 404）。
    if params.prepare {
        return error_response(ExpertError::NotFound(format!(
            "本地专家未安装: {expert_id}"
        )));
    }
    let auth = auth_of(&state, &headers).await;
    if auth.is_none() {
        return error_response(ExpertError::NotFound(format!(
            "expert not found: {expert_id}"
        )));
    }
    match fetch_summon_skills(&state.http_client, &state.gildata_base, auth, &expert_id).await {
        Ok(cloud_skills) => {
            let required: Vec<String> = cloud_skills
                .into_iter()
                .map(|s| {
                    s.slug
                        .filter(|v| !v.trim().is_empty())
                        .or(s.skill_name)
                        .or(s.name)
                        .unwrap_or_default()
                })
                .filter(|s| !s.trim().is_empty())
                .collect();
            Json(match_skills(&cwd, &state.codex_home, &required, &disabled)).into_response()
        }
        Err(e) => error_response(ExpertError::Cloud(502, format!("云端召唤失败: {e}"))),
    }
}

/// `POST /api/experts/markSummoned`。
pub async fn mark_expert_summoned(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(params): Json<MarkSummonedParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let id = params.id.trim().to_string();
    if id.is_empty() {
        return error_response(ExpertError::BadRequest("id is required".to_string()));
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    let now = now_millis();
    let slug = params
        .slug
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| id.clone());
    let name = params
        .name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| id.clone());
    let next = store
        .mark_summoned(LocalExpertRecord {
            id,
            name,
            slug,
            picture_url: params.picture_url.clone().unwrap_or_default(),
            enabled: true,
            create_time: now,
            update_time: now,
            use_time: now,
        })
        .await;
    Json(next).into_response()
}

/// `GET /api/experts/agentsMd?slug=`。
pub async fn get_expert_agents_md(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<AgentsMdParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let slug = match validate_slug(&params.slug) {
        Ok(s) => s,
        Err(e) => return error_response(ExpertError::BadRequest(e)),
    };
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    if store.get_local(&slug).is_none() {
        return error_response(ExpertError::NotFound(format!("expert not found: {slug}")));
    }
    Json(AgentsMdResponse {
        slug: slug.clone(),
        agents_md: store.read_agents_md(&slug),
    })
    .into_response()
}

/// `POST /api/experts/install{expertSlug,expertVersion?,force?}`：云端下载 → 校验 → 原子替换 → 注册表。
pub async fn install_expert(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(params): Json<InstallParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let slug = match validate_slug(&params.expert_slug) {
        Ok(s) => s,
        Err(e) => return error_response(ExpertError::BadRequest(e)),
    };
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    let auth = auth_of(&state, &headers).await;
    if auth.is_none() {
        return error_response(ExpertError::BadRequest(
            "安装需要上游鉴权（未登录，内存会话缺失）".to_string(),
        ));
    }
    let zip = match download_by_slug(
        &state.http_client,
        &state.gildata_base,
        auth,
        &slug,
        params.expert_version.as_deref(),
    )
    .await
    {
        Ok(b) => b,
        Err(e) => return error_response(ExpertError::Cloud(502, format!("下载专家包失败: {e}"))),
    };
    match install_package(store.experts_dir(), &slug, &zip, params.force) {
        Ok(installed) => match store
            .register(
                &installed.slug,
                &installed.agent_id,
                &installed.name,
                &installed.version,
                "cloud",
            )
            .await
        {
            Ok(entry) => Json(serde_json::json!({
                "ok": true,
                "slug": installed.slug,
                "agentId": installed.agent_id,
                "name": installed.name,
                "version": installed.version,
                "requiredSkills": installed.required_skills,
                "enabled": entry.enabled,
                "targetDir": installed.target_dir.to_string_lossy(),
            }))
            .into_response(),
            Err(e) => error_response(ExpertError::Internal(format!("写注册表失败: {e}"))),
        },
        Err(e) => match e {
            crate::experts::install::InstallError::BadRequest(m) => {
                error_response(ExpertError::BadRequest(m))
            }
            crate::experts::install::InstallError::Conflict(m) => {
                error_response(ExpertError::Cloud(409, m))
            }
            crate::experts::install::InstallError::Internal(m) => {
                error_response(ExpertError::Internal(m))
            }
        },
    }
}

/// `POST /api/experts/uninstall{slug}`：删目录 + 删注册表（可恢复备份 `.bak.expert-uninstall`）。
pub async fn uninstall_expert(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(params): Json<UninstallParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    match store.unregister(&params.slug).await {
        Ok(hit) => Json(serde_json::json!({ "ok": true, "removed": hit })).into_response(),
        Err(e) => error_response(ExpertError::BadRequest(e)),
    }
}

/// `POST /api/experts/enable{slug,enabled}`：生产级启用开关（ summon 403 门禁同源）。
pub async fn set_expert_enabled(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(params): Json<EnableParams>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return unauthorized();
    }
    let Some(store) = state.experts.as_ref() else {
        return error_response(ExpertError::Internal(
            "experts store not configured".to_string(),
        ));
    };
    match store.set_enabled(&params.slug, params.enabled).await {
        Ok(entry) => Json(entry).into_response(),
        Err(e) => error_response(ExpertError::BadRequest(e)),
    }
}
