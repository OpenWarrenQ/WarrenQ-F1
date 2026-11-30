//! 专家本地源类型：对标源 `src/agents/expert-types.ts:1-91`。
//! 全 camelCase，与前端 `entities/expert/types.ts` 同源。

use serde::{Deserialize, Serialize};

/// 专家分类（源 `ExpertCategory`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertCategory {
    pub id: String,
    #[serde(default)]
    pub type_name: String,
}

/// 专家信息（源 `ExpertInfo` 子集，MVP 只读本地 `agent.json + AGENTS.md`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertInfo {
    pub id: String,
    pub expert_name: String,
    #[serde(default)]
    pub expert_desc: String,
    #[serde(default)]
    pub expert_brief: String,
    #[serde(default)]
    pub expert_picture_url: String,
    #[serde(default)]
    pub expert_type_id: String,
    #[serde(default)]
    pub expert_slug: String,
    #[serde(default)]
    pub expert_version: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub prompts: Vec<String>,
    #[serde(default)]
    pub expert_field_list: Vec<String>,
    #[serde(default)]
    pub required_skills: Vec<String>,
    /// 本地安装目录绝对路径（`experts_dir/<slug>`，无则空串；云端专家无本地路径）。
    #[serde(default)]
    pub install_path: String,
    /// `AGENTS.md` 绝对路径（`experts_dir/<slug>/AGENTS.md`，无则空串）。
    #[serde(default)]
    pub agents_md_path: String,
}

/// 专家所需技能（源 `ExpertSkill` 最小集）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertSkill {
    pub slug: String,
    #[serde(default)]
    pub skill_name: String,
    #[serde(default)]
    pub description: String,
}

/// 技能匹配三态（源 `SkillMatchStatus` 原样）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SkillMatchStatus {
    #[serde(rename = "not-installed")]
    NotInstalled,
    #[serde(rename = "disabled")]
    Disabled,
    #[serde(rename = "installed")]
    Installed,
}

/// 召唤检测结果（源 `SkillMatchResult`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillMatchResult {
    pub skill: ExpertSkill,
    pub status: SkillMatchStatus,
}

/// 近期专家（源 `LocalExpertRecord`，`id→string` 归一由写入侧保证）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalExpertRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub picture_url: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub create_time: i64,
    #[serde(default)]
    pub update_time: i64,
    #[serde(default)]
    pub use_time: i64,
}

/// `agent.json` 注册源（来源包单根目录，零转换推荐）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentFile {
    #[serde(default, deserialize_with = "deserialize_string_or_number_opt")]
    pub id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub expert_type_id: Option<String>,
    #[serde(default)]
    pub expert_type_name: Option<String>,
    #[serde(default)]
    pub type_name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub expert_desc: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub expert_version: Option<String>,
}

/// 云端大整数 `id` 转字符串：数字/字符串均接受（对标源 `safeParseJson`）。
fn deserialize_string_or_number_opt<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::{self, Visitor};
    struct OptVisitor;
    impl<'de> Visitor<'de> for OptVisitor {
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
            d.deserialize_any(OptInnerVisitor)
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
    struct OptInnerVisitor;
    impl<'de> Visitor<'de> for OptInnerVisitor {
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
            if v.fract() == 0.0 {
                Ok(Some((v as i64).to_string()))
            } else {
                Ok(Some(v.to_string()))
            }
        }
    }
    deserializer.deserialize_option(OptVisitor)
}

/// 专家注册表条目（`web-experts.json`）：生产级启用开关与安装来源。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertRegistryEntry {
    pub slug: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled_by_skill: Option<bool>,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub installed_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

fn default_enabled() -> bool {
    true
}
