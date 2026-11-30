use schemars::JsonSchema;
use serde::Deserialize;
use serde::Serialize;
use ts_rs::TS;

/// Display item emitted by the `JY-*` financial data extension tools.
///
/// JY tools are extension-owned direct tools, so their visible lifecycle is
/// carried here rather than in an MCP or dynamic-tool item.
#[derive(Debug, Clone, Deserialize, Serialize, TS, JsonSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(rename_all = "camelCase")]
pub struct JyQueryItem {
    pub id: String,
    /// Tool name as advertised to the model, e.g. `JY-FinQuery`.
    pub tool: String,
    /// Natural-language query the model asked for.
    pub query: String,
    /// Lifecycle state: `inProgress`, `completed`, or `failed`.
    pub status: String,
    /// Upstream endpoint that served the call, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub endpoint: Option<String>,
    /// Short human-readable failure reason, when the call failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
}
