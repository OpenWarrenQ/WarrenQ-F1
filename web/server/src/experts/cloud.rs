//! 专家云端代理（生产级）：`typeList/list/summon/download/bySlug` 四端点。
//! - 基址来自 `AppState.gildata_base`（`--gildata-base-url`），缺失回 502，本地照常可用。
//! - 鉴权由调用方 `authorization` 头优先、缺头时 server 内存会话兜底 `Bearer`，不落盘不记日志。
//! - 超时：列表类 10s，下载 30s；`content-type` 含 `application/json` 即当错误体抛 `message`。
//! - 大整数 `id` 转字符串：Rust 侧用 `serde` 宽松反序列化（见 `types.rs`），不丢精度。

use serde::{Deserialize, Serialize};

use super::types::{ExpertCategory, ExpertInfo};

const LIST_TIMEOUT_SECS: u64 = 10;
const DOWNLOAD_TIMEOUT_SECS: u64 = 30;
/// 下载包上限（与技能包同口径收紧：原始 zip 50MB，解压后 100MB/1000 文件）。
pub const MAX_EXPERT_ARCHIVE_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_EXPERT_UNCOMPRESSED_BYTES: u64 = 100 * 1024 * 1024;
pub const MAX_EXPERT_FILES: usize = 1000;

#[derive(Debug)]
pub enum CloudError {
    NotConfigured(String),
    Upstream(String),
    BadResponse(String),
}

impl std::fmt::Display for CloudError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotConfigured(m) | Self::Upstream(m) | Self::BadResponse(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for CloudError {}

#[derive(Debug, Deserialize)]
struct Envelope<T> {
    #[serde(default)]
    success: bool,
    #[serde(default)]
    code: i64,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    data: Option<T>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudCategory {
    #[serde(default, deserialize_with = "de_opt_string")]
    id: Option<String>,
    #[serde(default)]
    type_name: Option<String>,
    #[serde(default)]
    type_name_alias: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
#[serde(rename_all = "camelCase")]
struct CloudExpert {
    #[serde(default, deserialize_with = "de_opt_string")]
    id: Option<String>,
    #[serde(default)]
    expert_name: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    expert_desc: Option<String>,
    #[serde(default)]
    expert_brief: Option<String>,
    #[serde(default)]
    expert_picture_url: Option<String>,
    #[serde(default, deserialize_with = "de_opt_string")]
    expert_type_id: Option<String>,
    #[serde(default)]
    expert_slug: Option<String>,
    #[serde(default)]
    slug: Option<String>,
    #[serde(default)]
    expert_version: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    prompts: Vec<String>,
    #[serde(default)]
    expert_field_list: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
#[serde(rename_all = "camelCase")]
pub struct CloudSkill {
    #[serde(default, deserialize_with = "de_opt_string")]
    pub id: Option<String>,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub skill_name: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

fn de_opt_string<'de, D>(d: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::{self, Visitor};
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = Option<String>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("string or number or null")
        }
        fn visit_none<E>(self) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(None)
        }
        fn visit_unit<E>(self) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(None)
        }
        fn visit_some<D>(self, d: D) -> Result<Self::Value, D::Error>
        where
            D: serde::Deserializer<'de>,
        {
            d.deserialize_any(Inner)
        }
        fn visit_bool<E>(self, v: bool) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_str<E>(self, v: &str) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_string<E>(self, v: String) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v))
        }
    }
    struct Inner;
    impl<'de> Visitor<'de> for Inner {
        type Value = Option<String>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("string or number")
        }
        fn visit_str<E>(self, v: &str) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_string<E>(self, v: String) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v))
        }
        fn visit_bool<E>(self, v: bool) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
        fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            Ok(Some(v.to_string()))
        }
    }
    d.deserialize_option(V)
}

/// 从请求头取 `authorization`（原样透传，不加 `Bearer` 前缀逻辑，由调用方决定）。
pub fn bearer_of(headers: &axum::http::HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty())
}

fn base_of(gildata_base: &Option<String>) -> Result<String, CloudError> {
    gildata_base
        .as_deref()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| CloudError::NotConfigured("gildata 上游未配置".to_string()))
}

/// 与 `handlers/gildata.rs` 通用转发走同一请求主体：复用调用方传入的共享
/// `reqwest::Client`（`main.rs` 按 `test.webhome` 自签放行配置），超时挂
/// `RequestBuilder::timeout`，不再自建裸 client（否则测服证书校验失败，
/// 表现为无状态码 `error sending request`，与技能广场成功率不一致）。
/// `GET {base}/assistant/v2/expert/typeList` → `ExpertCategory[]`。
pub async fn fetch_categories(
    http: &reqwest::Client,
    gildata_base: &Option<String>,
    authorization: Option<String>,
) -> Result<Vec<ExpertCategory>, CloudError> {
    let base = base_of(gildata_base)?;
    let url = format!("{base}/assistant/v2/expert/typeList");
    let mut req = http
        .get(&url)
        .timeout(std::time::Duration::from_secs(LIST_TIMEOUT_SECS));
    if let Some(auth) = authorization {
        req = req.header(axum::http::header::AUTHORIZATION, auth);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| CloudError::Upstream(format!("上游请求失败: {e}")))?;
    let status = resp.status();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| CloudError::Upstream(format!("读取上游失败: {e}")))?;
    if !status.is_success() {
        return Err(CloudError::Upstream(format!(
            "上游 {status}：{}",
            String::from_utf8_lossy(&bytes)
                .chars()
                .take(300)
                .collect::<String>()
        )));
    }
    let env: Envelope<Vec<CloudCategory>> = serde_json::from_slice(&bytes)
        .map_err(|e| CloudError::BadResponse(format!("解析分类失败: {e}")))?;
    if !env.success || env.code != 0 {
        return Err(CloudError::Upstream(
            env.message.unwrap_or_else(|| "上游业务失败".to_string()),
        ));
    }
    Ok(env
        .data
        .unwrap_or_default()
        .into_iter()
        .filter_map(|c| {
            let id = c.id?.trim().to_string();
            if id.is_empty() {
                return None;
            }
            let name = c
                .type_name
                .filter(|s| !s.trim().is_empty())
                .or(c.type_name_alias)
                .unwrap_or_else(|| id.clone());
            Some(ExpertCategory {
                id,
                type_name: name,
            })
        })
        .collect())
}

#[derive(Debug, Serialize)]
struct ListBody {
    #[serde(skip_serializing_if = "Option::is_none")]
    keyword: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "expertTypeId")]
    expert_type_id: Option<String>,
}

/// `POST {base}/assistant/v2/expert/list{keyword,expertTypeId}` → `ExpertInfo[]`。
pub async fn fetch_list(
    http: &reqwest::Client,
    gildata_base: &Option<String>,
    authorization: Option<String>,
    keyword: Option<String>,
    expert_type_id: Option<String>,
) -> Result<Vec<ExpertInfo>, CloudError> {
    let base = base_of(gildata_base)?;
    let url = format!("{base}/assistant/v2/expert/list");
    let mut req = http
        .post(&url)
        .timeout(std::time::Duration::from_secs(LIST_TIMEOUT_SECS))
        .json(&ListBody {
            keyword: keyword
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
            expert_type_id: expert_type_id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
        });
    if let Some(auth) = authorization {
        req = req.header(axum::http::header::AUTHORIZATION, auth);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| CloudError::Upstream(format!("上游请求失败: {e}")))?;
    let status = resp.status();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| CloudError::Upstream(format!("读取上游失败: {e}")))?;
    if !status.is_success() {
        return Err(CloudError::Upstream(format!(
            "上游 {status}：{}",
            String::from_utf8_lossy(&bytes)
                .chars()
                .take(300)
                .collect::<String>()
        )));
    }
    let env: Envelope<Vec<CloudExpert>> = serde_json::from_slice(&bytes)
        .map_err(|e| CloudError::BadResponse(format!("解析专家列表失败: {e}")))?;
    if !env.success || env.code != 0 {
        return Err(CloudError::Upstream(
            env.message.unwrap_or_else(|| "上游业务失败".to_string()),
        ));
    }
    Ok(env
        .data
        .unwrap_or_default()
        .into_iter()
        .filter_map(|c| {
            let id = c
                .id
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| c.slug.clone().or(c.expert_slug.clone()).unwrap_or_default());
            if id.trim().is_empty() {
                return None;
            }
            let name = c
                .expert_name
                .filter(|s| !s.trim().is_empty())
                .or(c.name)
                .unwrap_or_else(|| id.clone());
            let slug = c
                .expert_slug
                .filter(|s| !s.trim().is_empty())
                .or(c.slug)
                .unwrap_or_else(|| id.clone());
            let desc = c
                .expert_desc
                .filter(|s| !s.trim().is_empty())
                .or(c.expert_brief)
                .unwrap_or_default();
            Some(ExpertInfo {
                id: id.clone(),
                expert_name: name,
                expert_desc: desc.clone(),
                expert_brief: desc,
                expert_picture_url: c.expert_picture_url.unwrap_or_default(),
                expert_type_id: c.expert_type_id.clone().unwrap_or_default(),
                expert_slug: slug,
                expert_version: c.expert_version.or(c.version).unwrap_or_default(),
                tags: Vec::new(),
                prompts: c.prompts,
                expert_field_list: c.expert_field_list,
                required_skills: Vec::new(),
                install_path: String::new(),
                agents_md_path: String::new(),
            })
        })
        .collect())
}

#[derive(Debug, Serialize)]
struct SummonBody {
    #[serde(rename = "expertId")]
    expert_id: String,
}

/// `POST {base}/assistant/v2/expert/summon{expertId}` → `CloudSkill[]`（仅含 slug/name/desc）。
pub async fn fetch_summon_skills(
    http: &reqwest::Client,
    gildata_base: &Option<String>,
    authorization: Option<String>,
    expert_id: &str,
) -> Result<Vec<CloudSkill>, CloudError> {
    let base = base_of(gildata_base)?;
    let url = format!("{base}/assistant/v2/expert/summon");
    let mut req = http
        .post(&url)
        .timeout(std::time::Duration::from_secs(LIST_TIMEOUT_SECS))
        .json(&SummonBody {
            expert_id: expert_id.trim().to_string(),
        });
    if let Some(auth) = authorization {
        req = req.header(axum::http::header::AUTHORIZATION, auth);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| CloudError::Upstream(format!("上游请求失败: {e}")))?;
    let status = resp.status();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| CloudError::Upstream(format!("读取上游失败: {e}")))?;
    if !status.is_success() {
        return Err(CloudError::Upstream(format!(
            "上游 {status}：{}",
            String::from_utf8_lossy(&bytes)
                .chars()
                .take(300)
                .collect::<String>()
        )));
    }
    let env: Envelope<Vec<CloudSkill>> = serde_json::from_slice(&bytes)
        .map_err(|e| CloudError::BadResponse(format!("解析召唤技能失败: {e}")))?;
    if !env.success || env.code != 0 {
        return Err(CloudError::Upstream(
            env.message.unwrap_or_else(|| "上游业务失败".to_string()),
        ));
    }
    Ok(env.data.unwrap_or_default())
}

/// `POST {base}/assistant/v2/expert/download/bySlug{expertSlug,expertVersion?}` → zip bytes。
/// `content-type` 含 `application/json` 即当错误体抛 `message`（对标源 `expert-download`）。
pub async fn download_by_slug(
    http: &reqwest::Client,
    gildata_base: &Option<String>,
    authorization: Option<String>,
    expert_slug: &str,
    expert_version: Option<&str>,
) -> Result<Vec<u8>, CloudError> {
    let base = base_of(gildata_base)?;
    let url = format!("{base}/assistant/v2/expert/download/bySlug");
    let mut body = serde_json::Map::new();
    body.insert(
        "expertSlug".to_string(),
        serde_json::Value::String(expert_slug.trim().to_string()),
    );
    if let Some(v) = expert_version.map(str::trim).filter(|s| !s.is_empty()) {
        body.insert(
            "expertVersion".to_string(),
            serde_json::Value::String(v.to_string()),
        );
    }
    let mut req = http
        .post(&url)
        .timeout(std::time::Duration::from_secs(DOWNLOAD_TIMEOUT_SECS))
        .json(&body);
    if let Some(auth) = authorization {
        req = req.header(axum::http::header::AUTHORIZATION, auth);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| CloudError::Upstream(format!("上游请求失败: {e}")))?;
    let status = resp.status();
    let ctype = resp
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| CloudError::Upstream(format!("读取上游失败: {e}")))?;
    if bytes.len() > MAX_EXPERT_ARCHIVE_BYTES + 1024 * 1024 {
        return Err(CloudError::BadResponse(format!(
            "专家包超过 {}MB 限制",
            MAX_EXPERT_ARCHIVE_BYTES / (1024 * 1024)
        )));
    }
    if ctype.contains("application/json") {
        let env: Envelope<serde_json::Value> = serde_json::from_slice(&bytes)
            .map_err(|e| CloudError::BadResponse(format!("解析错误体失败: {e}")))?;
        return Err(CloudError::Upstream(
            env.message.unwrap_or_else(|| format!("上游 {status}")),
        ));
    }
    if !status.is_success() {
        return Err(CloudError::Upstream(format!("上游 {status}")));
    }
    if bytes.is_empty() {
        return Err(CloudError::BadResponse("空包".to_string()));
    }
    Ok(bytes.to_vec())
}
