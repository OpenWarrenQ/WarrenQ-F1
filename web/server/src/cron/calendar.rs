//! 交易日历：WarrenQ 主判 + 双休日兜底。
//!
//! 对旧项目 `src/cron/{trading-calendar,trading-calendar-warrenq,transaction-day-types,trading-calendar-gate}.ts`
//! 的 Rust 移植（主判优先、不可用时兜底）：
//! - 主判：`WarrenQ.Calendar.Financial.TransactionDayJudgeReport`
//!   `POST {GILDATA_FRONT_BASE_URL}/terminalWQ/ds/http/report/query`（FRONT 不带 `:8082`，对旧项目 `terminal-query-route.ts:78`）
//!   payload `{ApiName,WriteType:"json",Compress:"false",AppointedDateList:[东八YYYY-MM-DD],ExtParams:{}}`，
//!   鉴权 `Authorization: Bearer {token}` + `timestamp` + `Signature=HMAC-SHA256(key=token,msg=timestamp)`，
//!   token 来自 server 内存会话（`AppState.gildata_session`，登录即写，重启即失效）。
//! - 兜底：主判 `ok=false`/异常/未配置时，按东八双休日近似（周一~周五=交易日），与旧项目 `weekdayCheck` 一致。
//! - 缓存：`{market}\0{东八YYYY-MM-DD}` -> 结果，过期到 UTC 次日零点；上限 2000 条后清过期项。
//! - 判读：`judgeTransactionDayResponse` 移植（columnmeta 定位 `tradingdateflag` 列，兼容对象行多字段名）。

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::RwLock;

use super::types::TradingMarket;

/// 上游报告名（旧项目 `TRANSACTION_DAY_API`）。
pub const TRANSACTION_DAY_API: &str = "WarrenQ.Calendar.Financial.TransactionDayJudgeReport";
/// 上游路径（旧项目 `terminal-query-route.ts:68`）。
pub const UPSTREAM_PATH: &str = "/terminalWQ/ds/http/report/query";
const DEFAULT_TIMEOUT_SECS: u64 = 10;
const MAX_CACHE_ENTRIES: usize = 2000;

/// 日历判断结果（旧项目 `TradingDayCheckResult`）。
#[derive(Debug, Clone)]
pub struct TradingDayCheckResult {
    pub ok: bool,
    pub is_trading_day: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone)]
struct CacheEntry {
    result: TradingDayCheckResult,
    expires_at_ms: i64,
}

/// 交易日历客户端（旧项目 `createTradingCalendarAdapter(createWarrenqCalendarBackend())`）。
pub struct TradingCalendar {
    http_client: reqwest::Client,
    base_url: Option<String>,
    gildata_session: Arc<RwLock<Option<crate::infra::state::GildataSession>>>,
    cache: RwLock<HashMap<String, CacheEntry>>,
}

impl TradingCalendar {
    pub fn new(
        http_client: reqwest::Client,
        front_base_url: Option<String>,
        gildata_session: Arc<RwLock<Option<crate::infra::state::GildataSession>>>,
    ) -> Self {
        Self {
            http_client,
            base_url: front_base_url,
            gildata_session,
            cache: RwLock::new(HashMap::new()),
        }
    }

    /// 主判优先、不可用时兜底双休日（旧项目 adapter 语义）。
    pub async fn is_trading_day(
        &self,
        now_ms: i64,
        market: Option<TradingMarket>,
    ) -> TradingDayCheckResult {
        let m = market.unwrap_or_default();
        let date_str = match east8_date_string(now_ms) {
            Some(s) => s,
            None => {
                let (is_td, reason) = weekday_is_trading_day(now_ms);
                return TradingDayCheckResult {
                    ok: true,
                    is_trading_day: is_td,
                    reason: Some(reason.to_string()),
                };
            }
        };
        let key = format!("{}\0{}", m.as_str(), date_str);
        {
            let cache = self.cache.read().await;
            if let Some(entry) = cache.get(&key) {
                if now_ms < entry.expires_at_ms {
                    return entry.result.clone();
                }
            }
        }
        let primary = self.query_warrenq(&date_str).await;
        let final_result = if primary.ok {
            primary
        } else {
            let (is_td, _wd) = weekday_is_trading_day(now_ms);
            let primary_reason = primary.reason.unwrap_or_default();
            let reason = if primary_reason.trim().is_empty() {
                "calendar_error, 兜底 weekday".to_string()
            } else {
                format!("calendar_error, 兜底 weekday: {primary_reason}")
            };
            TradingDayCheckResult {
                ok: true,
                is_trading_day: is_td,
                reason: Some(reason),
            }
        };
        let expires = (now_ms.div_euclid(86_400_000) + 1) * 86_400_000;
        {
            let mut cache = self.cache.write().await;
            cache.insert(
                key,
                CacheEntry {
                    result: final_result.clone(),
                    expires_at_ms: expires,
                },
            );
            if cache.len() > MAX_CACHE_ENTRIES {
                cache.retain(|_, e| e.expires_at_ms > now_ms);
            }
        }
        final_result
    }

    /// 把候选时间调到最近交易日（保留时刻，+24h 步进，最多 14 天；找不到返回原值）。
    /// 对应旧项目 `jobs.ts adjustToTradingDay`。
    pub async fn adjust_to_trading_day(
        &self,
        candidate_ms: Option<i64>,
        market: TradingMarket,
    ) -> Option<i64> {
        let cand = candidate_ms?;
        for d in 0..14 {
            let test = cand.saturating_add((d as i64).saturating_mul(86_400_000));
            let check = self.is_trading_day(test, Some(market)).await;
            if check.is_trading_day {
                return Some(test);
            }
        }
        Some(cand)
    }

    async fn query_warrenq(&self, date_str: &str) -> TradingDayCheckResult {
        let base = match self.base_url.as_deref() {
            Some(b) => {
                let t = b.trim();
                if t.is_empty() {
                    return TradingDayCheckResult {
                        ok: false,
                        is_trading_day: false,
                        reason: Some("calendar_error: GILDATA_FRONT_BASE_URL 未配置".to_string()),
                    };
                }
                t.trim_end_matches('/').to_string()
            }
            None => {
                return TradingDayCheckResult {
                    ok: false,
                    is_trading_day: false,
                    reason: Some("calendar_error: GILDATA_FRONT_BASE_URL 未配置".to_string()),
                };
            }
        };
        let url = format!("{base}{UPSTREAM_PATH}");
        let payload = serde_json::json!({
            "ApiName": TRANSACTION_DAY_API,
            "WriteType": "json",
            "Compress": "false",
            "AppointedDateList": [date_str],
            "ExtParams": {},
        });
        let token_opt = self.resolve_token().await;
        let timestamp = super::schedule::now_ms().to_string();
        let mut req = self
            .http_client
            .post(url)
            .json(&payload)
            .timeout(Duration::from_secs(DEFAULT_TIMEOUT_SECS));
        if let Some(token) = token_opt {
            let ts = timestamp.clone();
            let sig = hmac_sha256_hex(&token, &ts).unwrap_or_default();
            req = req
                .header("Authorization", format!("Bearer {token}"))
                .header("timestamp", ts)
                .header("Signature", sig);
        }
        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                return TradingDayCheckResult {
                    ok: false,
                    is_trading_day: false,
                    reason: Some(format!("calendar_error: {e}")),
                };
            }
        };
        if !resp.status().is_success() {
            return TradingDayCheckResult {
                ok: false,
                is_trading_day: false,
                reason: Some(format!("calendar_error: HTTP {}", resp.status())),
            };
        }
        let data: serde_json::Value = match resp.json().await {
            Ok(v) => v,
            Err(e) => {
                return TradingDayCheckResult {
                    ok: false,
                    is_trading_day: false,
                    reason: Some(format!("calendar_error: decode {e}")),
                };
            }
        };
        if let Some(obj) = data.as_object() {
            if let Some(code) = obj.get("code").and_then(|c| c.as_i64()) {
                if code != 0 {
                    let msg = obj.get("msg").and_then(|m| m.as_str()).unwrap_or_default();
                    let reason = if msg.trim().is_empty() {
                        format!("calendar_error: 业务 code={code}")
                    } else {
                        format!("calendar_error: 业务 code={code} {msg}")
                    };
                    return TradingDayCheckResult {
                        ok: false,
                        is_trading_day: false,
                        reason: Some(reason),
                    };
                }
            }
        }
        if let Some(judged) = judge_transaction_day_response(&data) {
            if judged {
                return TradingDayCheckResult {
                    ok: true,
                    is_trading_day: true,
                    reason: None,
                };
            }
            return TradingDayCheckResult {
                ok: true,
                is_trading_day: false,
                reason: Some("非交易日".to_string()),
            };
        }
        let (rows_opt, _) = extract_rows_payload(&data);
        match rows_opt {
            Some(rows) if !rows.is_empty() => TradingDayCheckResult {
                ok: true,
                is_trading_day: true,
                reason: Some("有返回数据但无法判定，按交易日处理".to_string()),
            },
            _ => TradingDayCheckResult {
                ok: true,
                is_trading_day: false,
                reason: Some("空结果集，按非交易日处理".to_string()),
            },
        }
    }

    async fn resolve_token(&self) -> Option<String> {
        let guard = self.gildata_session.read().await;
        let session = guard.as_ref()?;
        let token = session.token.trim().to_string();
        if token.is_empty() {
            return None;
        }
        Some(token)
    }
}

fn east8_date_string(now_ms: i64) -> Option<String> {
    let secs = now_ms.div_euclid(1000);
    let nsecs = now_ms.rem_euclid(1000) as u32 * 1_000_000;
    let utc = chrono::DateTime::from_timestamp(secs, nsecs)?;
    let offset = chrono::FixedOffset::east_opt(8 * 3600)?;
    let east = utc.with_timezone(&offset);
    Some(east.format("%Y-%m-%d").to_string())
}

fn weekday_is_trading_day(now_ms: i64) -> (bool, &'static str) {
    let secs = now_ms.div_euclid(1000);
    let nsecs = now_ms.rem_euclid(1000) as u32 * 1_000_000;
    let utc = match chrono::DateTime::from_timestamp(secs, nsecs) {
        Some(v) => v,
        None => return (true, "weekday 兜底"),
    };
    let offset = match chrono::FixedOffset::east_opt(8 * 3600) {
        Some(o) => o,
        None => return (true, "weekday 兜底"),
    };
    let east = utc.with_timezone(&offset);
    use chrono::Datelike;
    let wd = east.weekday();
    if wd == chrono::Weekday::Sat || wd == chrono::Weekday::Sun {
        (false, "周末")
    } else {
        (true, "weekday 按双休日近似")
    }
}

fn hmac_sha256_hex(key: &str, msg: &str) -> Option<String> {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;
    let mut mac = match Hmac::<Sha256>::new_from_slice(key.as_bytes()) {
        Ok(m) => m,
        Err(_) => return None,
    };
    use hmac::digest::Update;
    Update::update(&mut mac, msg.as_bytes());
    let out = mac.finalize().into_bytes();
    Some(hex::encode(out))
}

fn coerce_trading_flag(v: &serde_json::Value) -> Option<bool> {
    match v {
        serde_json::Value::Bool(b) => Some(*b),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                if i == 1 {
                    return Some(true);
                }
                if i == 0 {
                    return Some(false);
                }
                return None;
            }
            if let Some(u) = n.as_u64() {
                if u == 1 {
                    return Some(true);
                }
                if u == 0 {
                    return Some(false);
                }
            }
            None
        }
        serde_json::Value::String(s) => {
            let t = s.trim().to_lowercase();
            if t == "true" || t == "1" || t == "是" || t == "交易日" {
                return Some(true);
            }
            if t == "false" || t == "0" || t == "否" || t == "非交易日" || t == "休市" {
                return Some(false);
            }
            None
        }
        _ => None,
    }
}

fn locate_trading_flag_index(
    columnmeta: &serde_json::Map<String, serde_json::Value>,
) -> Option<usize> {
    for (idx, key) in columnmeta.keys().enumerate() {
        let low = key.to_lowercase();
        if low.contains("trading") || low.contains("transaction") || low.contains("trade") {
            return Some(idx);
        }
    }
    None
}

fn judge_array_rows(
    rows: &[serde_json::Value],
    columnmeta: Option<&serde_json::Map<String, serde_json::Value>>,
) -> Option<bool> {
    let flag_idx = columnmeta.and_then(locate_trading_flag_index);
    for row in rows {
        let arr = match row.as_array() {
            Some(a) => a,
            None => continue,
        };
        let v = match flag_idx {
            Some(i) => arr.get(i).or_else(|| arr.last()),
            None => arr.last(),
        };
        if let Some(cell) = v {
            if let Some(judged) = coerce_trading_flag(cell) {
                return Some(judged);
            }
        }
    }
    None
}

fn extract_rows_payload(
    res: &serde_json::Value,
) -> (
    Option<&Vec<serde_json::Value>>,
    Option<&serde_json::Map<String, serde_json::Value>>,
) {
    let obj = match res.as_object() {
        Some(o) => o,
        None => return (None, None),
    };
    let source: &serde_json::Map<String, serde_json::Value> =
        obj.get("data").and_then(|d| d.as_object()).unwrap_or(obj);
    let rows = source.get("rows").and_then(|r| r.as_array());
    let meta = source
        .get("columnmeta")
        .and_then(|m| m.as_object())
        .or_else(|| obj.get("columnmeta").and_then(|m| m.as_object()));
    (rows, meta)
}

fn judge_object_row(obj: &serde_json::Map<String, serde_json::Value>) -> Option<bool> {
    let keys = [
        "IsTradingDay",
        "isTradingDay",
        "IsTransactionDay",
        "TransactionDayJudge",
        "tradingDay",
        "tradingdateflag",
        "tradingDateFlag",
        "flag",
        "isTradeDay",
    ];
    for k in keys {
        if let Some(v) = obj.get(k) {
            if let Some(judged) = coerce_trading_flag(v) {
                return Some(judged);
            }
        }
    }
    None
}

fn judge_transaction_day_response(res: &serde_json::Value) -> Option<bool> {
    let (rows_opt, meta_opt) = extract_rows_payload(res);
    let rows = match rows_opt {
        Some(r) if !r.is_empty() => r,
        _ => return None,
    };
    let has_array = rows.iter().any(|r| r.is_array());
    if has_array {
        if let Some(judged) = judge_array_rows(rows, meta_opt) {
            return Some(judged);
        }
    }
    for row in rows {
        if let Some(obj) = row.as_object() {
            if let Some(judged) = judge_object_row(obj) {
                return Some(judged);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(ok: bool, msg: &str) {
        if !ok {
            panic!("assertion failed: {msg}");
        }
    }

    #[test]
    fn coerce_flags() {
        check(
            coerce_trading_flag(&serde_json::Value::Bool(true)) == Some(true),
            "bool true",
        );
        check(
            coerce_trading_flag(&serde_json::json!(1)) == Some(true),
            "num 1",
        );
        check(
            coerce_trading_flag(&serde_json::json!(0)) == Some(false),
            "num 0",
        );
        check(
            coerce_trading_flag(&serde_json::json!("交易日")) == Some(true),
            "cn true",
        );
        check(
            coerce_trading_flag(&serde_json::json!("非交易日")) == Some(false),
            "cn false",
        );
        check(
            coerce_trading_flag(&serde_json::json!("休市")) == Some(false),
            "cn closed",
        );
        check(
            coerce_trading_flag(&serde_json::json!("maybe")).is_none(),
            "unknown none",
        );
    }

    #[test]
    fn judge_array_with_meta() {
        let res = serde_json::json!({
            "columnmeta": {"appointdate": "DATE", "tradingdateflag": "BOOLBOX"},
            "rows": [["2026-01-01", true], ["2026-01-02", false]],
        });
        check(
            judge_transaction_day_response(&res) == Some(true),
            "first row true",
        );
    }

    #[test]
    fn judge_object_row_names() {
        let res = serde_json::json!({
            "data": {
                "columnmeta": {},
                "rows": [{"IsTradingDay": false}],
            }
        });
        check(
            judge_transaction_day_response(&res) == Some(false),
            "object false",
        );
    }

    #[test]
    fn east8_and_weekday() {
        // 2026-01-01T00:00:00Z = 周四，东八仍 2026-01-01
        let ms = 1_767_225_600_000;
        let s = east8_date_string(ms).unwrap_or_default();
        check(s == "2026-01-01", "east8 date");
        let (is_td, _) = weekday_is_trading_day(ms);
        check(is_td, "thu trading");
    }
}
