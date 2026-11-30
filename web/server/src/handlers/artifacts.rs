//! 工作区最近产物：`GET /api/workspaces/{id}/files/recent`。
//!
//! B 方案：以后端文件系统为准，前端只做合并展示，不再解析模型说话。
//! - 只接受已登记工作区 id（`store` 小表），扫该 `cwd` 下最近改动的可预览文件；
//! - 递归深 4 层，跳过 `.git/node_modules/target/dist`，2s 超时 + 8000 条截断；
//! - 扩展名与 `media.rs` 同口径（保证 `/api/media?path=` 必 200），超 50MB 跳过；
//! - 同工作区 2s TTL 缓存（存 Top100 全量，按 `sinceMs` 再过滤），防 turn 内多次 `item/completed` 打爆。

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::infra::state::AppState;

/// 扫描超时（前端 turn 内多次触发由防抖 + 本缓存兜住，大目录也不卡）。
const SCAN_TIMEOUT: Duration = Duration::from_secs(2);
/// 递归深度（`@` 文件弹窗同口径有界递归，见 `ChatView` 触发器注释）。
const MAX_DEPTH: u8 = 4;
/// 单次遍历访问上限（防大目录）。
const MAX_VISITED: usize = 8000;
/// 缓存全量 TopN（按 `mtime` 倒序，请求再按 `sinceMs/limit` 切片）。
const CACHE_TOP_N: usize = 100;
/// 缓存存活（同工作区 2s 内重复请求直接复用）。
const CACHE_TTL: Duration = Duration::from_secs(2);
/// 默认返回条数 / 硬上限。
const DEFAULT_LIMIT: usize = 50;
const MAX_LIMIT: usize = 100;
/// 本地单文件上限（与 `media.rs` 同值，超限预览必 413，直接不返回）。
const MAX_LOCAL_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// 忽略目录（与前端 `@` 触发器同名单，见 `02-web-map.md` 关键行为）。
const IGNORED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist"];

/// 可预览扩展名（与 `media.rs ALLOWED_EXTENSIONS` 同口径，保证点击必 200）。
/// 图片/音视频（浏览器可播）+ 常用文档（office/wps/open-doc/rtf/epub，原样下载预览）+ 纯文本代码（text 直出只看不跑；html/htm 强制 text/plain 防 XSS）。
const ALLOWED_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "avif", "tif", "tiff", "heic",
    "heif", "mp4", "webm", "mov", "m4v", "mkv", "avi", "mp3", "wav", "ogg", "m4a", "aac", "flac",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "epub", "wps",
    "et", "dps", "md", "markdown", "txt", "log", "json", "jsonl", "csv", "tsv", "xml", "yaml",
    "yml", "toml", "ini", "cfg", "conf", "html", "htm", "css", "js", "mjs", "cjs", "ts", "tsx",
    "jsx", "vue", "py", "rs", "go", "java", "c", "h", "cpp", "hpp", "cs", "php", "rb", "sql", "sh",
    "bat", "ps1", "tex", "rst", "adoc", "org",
];

/// 查询参数（camelCase 与前端一致）。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFilesQuery {
    pub since_ms: Option<i64>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub size: i64,
    pub mtime_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFilesResponse {
    pub files: Vec<RecentFile>,
    pub scanned_at: i64,
}

struct CachedEntry {
    at: Instant,
    files: Vec<RecentFile>,
}

fn cache() -> &'static tokio::sync::Mutex<HashMap<String, CachedEntry>> {
    static CELL: OnceLock<tokio::sync::Mutex<HashMap<String, CachedEntry>>> = OnceLock::new();
    CELL.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

fn now_ms() -> i64 {
    system_time_to_ms(SystemTime::now())
}

fn system_time_to_ms(t: SystemTime) -> i64 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => {
            let ms = d.as_millis();
            if ms > i64::MAX as u128 {
                i64::MAX
            } else {
                ms as i64
            }
        }
        Err(_) => 0,
    }
}

fn is_allowed_file(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => {
            let lower = ext.to_ascii_lowercase();
            ALLOWED_EXTENSIONS.iter().any(|a| *a == lower)
        }
        None => false,
    }
}

/// 同步扫描（跑在 `spawn_blocking` 里，不占 async 运行时）。
fn scan_recent_files_blocking(root: &Path) -> Vec<RecentFile> {
    let deadline = Instant::now() + SCAN_TIMEOUT;
    let mut out: Vec<RecentFile> = Vec::new();
    let mut stack: Vec<(std::path::PathBuf, u8)> = vec![(root.to_path_buf(), 0)];
    let mut visited: usize = 0;

    while let Some((dir, depth)) = stack.pop() {
        if Instant::now() > deadline {
            break;
        }
        if depth > MAX_DEPTH {
            continue;
        }
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries {
            if Instant::now() > deadline || visited >= MAX_VISITED {
                break;
            }
            visited += 1;
            let entry = match entry {
                Ok(e) => e,
                Err(_) => continue,
            };
            let file_type = match entry.file_type() {
                Ok(f) => f,
                Err(_) => continue,
            };
            // 符号链接一律跳过（防逃逸 + 防环）。
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if depth >= MAX_DEPTH {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if IGNORED_DIRS.iter().any(|d| *d == name) {
                    continue;
                }
                stack.push((entry.path(), depth + 1));
            } else if file_type.is_file() {
                let path = entry.path();
                if !is_allowed_file(&path) {
                    continue;
                }
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                if meta.len() > MAX_LOCAL_FILE_BYTES {
                    continue;
                }
                let modified = match meta.modified() {
                    Ok(t) => t,
                    Err(_) => continue,
                };
                let size = if meta.len() > i64::MAX as u64 {
                    i64::MAX
                } else {
                    meta.len() as i64
                };
                out.push(RecentFile {
                    path: path.to_string_lossy().to_string(),
                    size,
                    mtime_ms: system_time_to_ms(modified),
                });
            }
        }
        if visited >= MAX_VISITED || Instant::now() > deadline {
            break;
        }
    }

    out.sort_by_key(|f| std::cmp::Reverse(f.mtime_ms));
    out.truncate(CACHE_TOP_N);
    out
}

/// `GET /api/workspaces/{id}/files/recent?sinceMs=&limit=`。
pub async fn list_recent_files(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(workspace_id): AxumPath<String>,
    Query(query): Query<RecentFilesQuery>,
) -> Response {
    if state.auth.check(&headers).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "unauthorized" })),
        )
            .into_response();
    }
    let workspace_id = workspace_id.trim().to_string();
    if workspace_id.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "workspace id is required" })),
        )
            .into_response();
    }
    let cwd = {
        let mut found: Option<String> = None;
        for workspace in state.store.list().await {
            if workspace.id == workspace_id {
                found = Some(workspace.cwd);
                break;
            }
        }
        match found {
            Some(c) => c,
            None => {
                return (
                    StatusCode::NOT_FOUND,
                    Json(serde_json::json!({ "error": "workspace not found" })),
                )
                    .into_response();
            }
        }
    };
    let root = std::path::PathBuf::from(&cwd);
    if !root.is_absolute() || !root.is_dir() {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "workspace cwd not available" })),
        )
            .into_response();
    }

    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let since_ms = query.since_ms;

    // 2s TTL：命中直接复用全量，再按本次 sinceMs/limit 切片。
    let full: Vec<RecentFile> = {
        let guard = cache().lock().await;
        if let Some(hit) = guard.get(&workspace_id) {
            if hit.at.elapsed() < CACHE_TTL {
                hit.files.clone()
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        }
    };
    let full = if full.is_empty() {
        let scanned = tokio::task::spawn_blocking(move || scan_recent_files_blocking(&root)).await;
        let files: Vec<RecentFile> = scanned.unwrap_or_default();
        let mut guard = cache().lock().await;
        guard.insert(
            workspace_id.clone(),
            CachedEntry {
                at: Instant::now(),
                files: files.clone(),
            },
        );
        files
    } else {
        full
    };

    let files: Vec<RecentFile> = full
        .into_iter()
        .filter(|f| since_ms.is_none_or(|since| f.mtime_ms >= since))
        .take(limit)
        .collect();

    Json(RecentFilesResponse {
        files,
        scanned_at: now_ms(),
    })
    .into_response()
}
