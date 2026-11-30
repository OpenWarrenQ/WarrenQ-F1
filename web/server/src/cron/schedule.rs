//! 下次触发时间计算：对 `src/cron/schedule.ts`（`computeNextRunAtMs`）的 Rust 移植。
//!
//! - `at`：绝对时间（RFC3339 / `YYYY-MM-DD HH:MM:SS` / epoch 毫秒 olan）未来才有效。
//! - `every`：`anchorMs + k*everyMs`（`anchor` 缺省=任务创建时间，此处由调用方传入 now）。
//! - `cron`：5 字段 `分 时 日 月 周`（兼容首段为 `0` 的 6 字段；其他秒字段视为非法）。
//! - 时区：仅识别 `UTC` 与 `Asia/Shanghai`（及等价写法），其余回退系统本地时区。
//! - `tradingDayOnly`：Phase-1 近似——仅跳过双休日（旧项目注释亦如此），交易日历二期再接。
//! - `activeHours`：窗口外不触发，`nextRun` 直接指向窗口内下一槽（首槽=开始，两端闭区间）。

use chrono::{DateTime, Local, TimeZone};
use serde::{Deserialize, Serialize};

use super::types::{ActiveHours, Schedule};

/// 兼容 chrono 0.4 新旧 API：统一用 `DateTime::from_timestamp` 拿本地偏移。
fn local_offset_secs_at(now_ms: i64) -> i32 {
    let secs = now_ms.div_euclid(1000);
    let nsecs = (now_ms.rem_euclid(1000) as u32) * 1_000_000;
    match DateTime::from_timestamp(secs, nsecs) {
        Some(dt) => Local
            .from_utc_datetime(&dt.naive_utc())
            .offset()
            .local_minus_utc(),
        None => 0,
    }
}

fn resolve_offset_secs(tz: Option<&str>, now_ms: i64) -> i32 {
    let name = tz.unwrap_or("").trim().to_lowercase();
    if name.is_empty() {
        return local_offset_secs_at(now_ms);
    }
    if name == "utc" || name == "gmt" || name == "z" || name == "+00:00" || name == "+0000" {
        return 0;
    }
    if name.contains("shanghai")
        || name.contains("beijing")
        || name == "asia/shanghai"
        || name == "cst"
        || name == "+08:00"
        || name == "+0800"
        || name == "gmt+8"
        || name == "utc+8"
    {
        return 8 * 3600;
    }
    local_offset_secs_at(now_ms)
}

/// 当前毫秒时间戳。
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 解析绝对时间：epoch 毫秒数字 → RFC3339 → 本地/上海朴素时间 → 上海朴素日期。
pub fn parse_at_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(ms) = s.parse::<i64>() {
        return if ms > 0 { Some(ms) } else { None };
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp_millis());
    }
    // 朴素时间：缺时区时按上海 +08:00 解（与旧项目 UI 默认一致）。
    const NAIVE_FMT: &[&str] = &[
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
    ];
    for fmt in NAIVE_FMT {
        if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, fmt) {
            return Some(naive.and_utc().timestamp_millis() - 8 * 3600 * 1000);
        }
        if let Ok(date) = chrono::NaiveDate::parse_from_str(s, fmt) {
            match date.and_hms_opt(0, 0, 0) {
                Some(midnight) => {
                    return Some(midnight.and_utc().timestamp_millis() - 8 * 3600 * 1000);
                }
                None => continue,
            }
        }
    }
    None
}

fn is_leap(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap(year) => 29,
        2 => 28,
        _ => 30,
    }
}

/// 把（本地墙钟 date/time）转回 UTC ms。输入为偏移后的墙钟毫秒。
fn wall_to_utc_ms(wall_ms: i64, offset_secs: i32) -> i64 {
    wall_ms - i64::from(offset_secs) * 1000
}

/// 从 UTC ms 取墙钟字段（年/月/日/时/分/周几，周日=0）。
fn wall_fields(utc_ms: i64, offset_secs: i32) -> (i32, u32, u32, u32, u32, u32) {
    let wall_ms = utc_ms + i64::from(offset_secs) * 1000;
    let days = wall_ms.div_euclid(86_400_000);
    let ms_of_day = wall_ms.rem_euclid(86_400_000);
    // Howard Hinnant days-from-civil.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    y += i64::from(if m <= 2 { 1 } else { 0 });
    let hour = (ms_of_day / 3_600_000) as u32;
    let minute = ((ms_of_day % 3_600_000) / 60_000) as u32;
    // 1970-01-01 周四(4)；周日=0。
    let dow = ((days % 7 + 7 + 4) % 7) as u32;
    (y as i32, m, d, hour, minute, dow)
}

fn wall_day_start_utc(
    day_offset: i64,
    base_utc_ms: i64,
    offset_secs: i32,
    hh: u32,
    mm: u32,
) -> i64 {
    let wall_ms = base_utc_ms + i64::from(offset_secs) * 1000;
    let day_start_wall = wall_ms.div_euclid(86_400_000) * 86_400_000;
    let target_wall = day_start_wall
        + day_offset * 86_400_000
        + i64::from(hh) * 3_600_000
        + i64::from(mm) * 60_000;
    wall_to_utc_ms(target_wall, offset_secs)
}

fn parse_hhmm(s: &str) -> Option<(u32, u32)> {
    let (h, m) = s.trim().split_once(':')?;
    let hh: u32 = h.trim().parse().ok()?;
    let mm: u32 = m.trim().parse().ok()?;
    if hh < 24 && mm < 60 {
        Some((hh, mm))
    } else {
        None
    }
}

fn weekday_allowed(weekdays: Option<&Vec<u8>>, dow_sun0: u32) -> bool {
    match weekdays {
        None => true,
        Some(list) if list.is_empty() => true,
        Some(list) => list.iter().any(|w| (*w % 7) as u32 == dow_sun0),
    }
}

fn is_weekend_utc(utc_ms: i64, offset_secs: i32) -> bool {
    let (_, _, _, _, _, dow) = wall_fields(utc_ms, offset_secs);
    dow == 0 || dow == 6
}

// ── cron 表达式 ──────────────────────────────────────────────

#[derive(Debug, Clone)]
pub(crate) struct CronFields {
    minute: Vec<bool>,
    hour: Vec<bool>,
    dom: Vec<bool>,
    month: Vec<bool>,
    dow: Vec<bool>,
    dom_star: bool,
    dow_star: bool,
}

/// cron 错误（供调用方记 `lastError` / 状态 `invalid`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronExprError(pub String);

fn parse_field(
    s: &str,
    min: i32,
    max: i32,
    names: Option<&[(&str, i32)]>,
) -> Result<(Vec<bool>, bool), CronExprError> {
    let mut bits = vec![false; (max - min + 1) as usize];
    let mut is_star = false;
    let token_to_num = |t: &str| -> Result<i32, CronExprError> {
        let t = t.trim().to_lowercase();
        if let Some(list) = names {
            let short = if t.len() > 3 { &t[..3] } else { &t[..] };
            for (name, v) in list {
                if *name == short {
                    return Ok(*v);
                }
            }
        }
        t.parse::<i32>()
            .map_err(|_| CronExprError(format!("bad cron field value: {t}")))
    };
    for part in s.split(',') {
        let part = part.trim();
        if part.is_empty() {
            return Err(CronExprError("empty cron field part".to_string()));
        }
        if part == "*" {
            is_star = true;
            for b in bits.iter_mut() {
                *b = true;
            }
            continue;
        }
        let (range, step) = match part.split_once('/') {
            Some((r, st)) => {
                let n: i32 = st
                    .parse()
                    .map_err(|_| CronExprError(format!("bad cron step: {st}")))?;
                if n <= 0 {
                    return Err(CronExprError(format!("bad cron step: {st}")));
                }
                (r, n)
            }
            None => (part, 1),
        };
        let (lo, hi) = if range == "*" {
            is_star = step == 1;
            (min, max)
        } else if let Some((a, b)) = range.split_once('-') {
            (token_to_num(a)?, token_to_num(b)?)
        } else {
            let v = token_to_num(range)?;
            (v, if step == 1 { v } else { max })
        };
        if lo < min || hi > max || lo > hi {
            return Err(CronExprError(format!("cron value out of range: {part}")));
        }
        let mut v = lo;
        while v <= hi {
            bits[(v - min) as usize] = true;
            v += step;
        }
    }
    Ok((bits, is_star))
}

const MONTH_NAMES: &[(&str, i32)] = &[
    ("jan", 1),
    ("feb", 2),
    ("mar", 3),
    ("apr", 4),
    ("may", 5),
    ("jun", 6),
    ("jul", 7),
    ("aug", 8),
    ("sep", 9),
    ("oct", 10),
    ("nov", 11),
    ("dec", 12),
];
const DOW_NAMES: &[(&str, i32)] = &[
    ("sun", 0),
    ("mon", 1),
    ("tue", 2),
    ("wed", 3),
    ("thu", 4),
    ("fri", 5),
    ("sat", 6),
];

fn normalize_dow(s: &str) -> String {
    s.split(',')
        .map(|p| {
            // `7` 视为周日（与 Vixie cron 一致）。
            let t = p.trim();
            if t == "7" {
                "0".to_string()
            } else {
                t.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(",")
}

pub fn parse_cron_expr(expr: &str) -> Result<CronFields, CronExprError> {
    let parts: Vec<&str> = expr.split_whitespace().collect();
    let fields: Vec<&str> = if parts.len() == 6 {
        if parts[0].trim() != "0" {
            return Err(CronExprError(
                "6-field cron with non-zero seconds is not supported (use 5 fields)".to_string(),
            ));
        }
        parts[1..].to_vec()
    } else if parts.len() == 5 {
        parts
    } else {
        return Err(CronExprError(format!(
            "cron expr needs 5 fields, got {}",
            parts.len()
        )));
    };
    let (minute, _) = parse_field(fields[0], 0, 59, None)?;
    let (hour, _) = parse_field(fields[1], 0, 23, None)?;
    let (dom, dom_star) = parse_field(fields[2], 1, 31, None)?;
    let (month, _) = parse_field(fields[3], 1, 12, Some(MONTH_NAMES))?;
    let (dow, dow_star) = parse_field(&normalize_dow(fields[4]), 0, 6, Some(DOW_NAMES))?;
    Ok(CronFields {
        minute,
        hour,
        dom,
        month,
        dow,
        dom_star,
        dow_star,
    })
}

fn cron_match(f: &CronFields, month: u32, dom: u32, hour: u32, minute: u32, dow: u32) -> bool {
    if !f.minute[minute as usize] || !f.hour[hour as usize] || !f.month[(month - 1) as usize] {
        return false;
    }
    let dom_ok = dom <= 31 && f.dom[(dom - 1) as usize];
    let dow_ok = f.dow[dow as usize];
    match (f.dom_star, f.dow_star) {
        (true, true) => true,
        (true, false) => dow_ok,
        (false, true) => dom_ok,
        (false, false) => dom_ok || dow_ok,
    }
}

/// 在墙钟分钟 improved 上迭代找下一命中（上限 366 天）。
fn next_cron_wall_minute(f: &CronFields, now_utc_ms: i64, offset_secs: i32) -> Option<i64> {
    let wall_now = now_utc_ms + i64::from(offset_secs) * 1000;
    let mut wall_min = wall_now.div_euclid(60_000) * 60_000 + 60_000;
    let end = wall_min + 366 * 86_400_000;
    while wall_min <= end {
        let utc = wall_to_utc_ms(wall_min, offset_secs);
        let (y, mo, d, h, mi, dow) = wall_fields(utc, offset_secs);
        if d <= days_in_month(y, mo) && cron_match(f, mo, d, h, mi, dow) {
            return Some(utc);
        }
        wall_min += 60_000;
    }
    None
}

// ── 主入口 ───────────────────────────────────────────────────

/// 计算下次触发时间（ms）。`None` = 无下次（如 `at` 已过期 / 超出 `validTo` / 表达式非法）。
pub fn compute_next_run(
    schedule: &Schedule,
    job_created_at_ms: i64,
    now_ms: i64,
    valid_from: Option<&str>,
    valid_to: Option<&str>,
) -> Option<i64> {
    let tz_name = match schedule {
        Schedule::Cron { tz, .. } => tz.as_deref(),
        Schedule::At { .. } | Schedule::Every { .. } => None,
    };
    let active_tz = match schedule {
        Schedule::Cron { tz, .. } => tz.as_deref(),
        _ => schedule.active_hours().and_then(|a| a.timezone.as_deref()),
    };
    let offset = resolve_offset_secs(tz_name.or(active_tz), now_ms);

    let mut next = match schedule {
        Schedule::At { at, .. } => {
            let t = parse_at_ms(at)?;
            if t <= now_ms {
                return None;
            }
            t
        }
        Schedule::Every {
            every_ms,
            anchor_ms,
            weekdays,
            ..
        } => {
            if *every_ms <= 0 {
                return None;
            }
            let anchor = anchor_ms.unwrap_or(job_created_at_ms);
            if now_ms < anchor {
                anchor
            } else {
                let elapsed = now_ms - anchor;
                let steps = elapsed.div_euclid(*every_ms) + 1;
                let mut cand = anchor + steps * (*every_ms);
                // weekdays 过滤：逐天推进到允许的周几（上限 8 天防死循环）。
                if let Some(list) = weekdays {
                    if !list.is_empty() {
                        for _ in 0..8 {
                            let (_, _, _, _, _, dow) = wall_fields(cand, offset);
                            if weekday_allowed(Some(list), dow) {
                                break;
                            }
                            // 跳到下一天 00:00（墙钟）。
                            let wall = cand + i64::from(offset) * 1000;
                            let next_day = wall.div_euclid(86_400_000) * 86_400_000 + 86_400_000;
                            cand = wall_to_utc_ms(next_day, offset);
                        }
                        let (_, _, _, _, _, dow) = wall_fields(cand, offset);
                        if !weekday_allowed(Some(list), dow) {
                            return None;
                        }
                    }
                }
                cand
            }
        }
        Schedule::Cron { expr, .. } => {
            let fields = parse_cron_expr(expr).ok()?;
            next_cron_wall_minute(&fields, now_ms, offset)?
        }
    };

    // stagger：确定性加半窗（避免整点惊群；旧项目为随机窗，此处确定性可复现）。
    if let Schedule::Cron {
        stagger_ms: Some(s),
        ..
    } = schedule
    {
        if *s > 0 {
            next += s / 2;
        }
    }

    // tradingDayOnly：跳过双休日（逐天推进，上限 14 天）。
    if schedule.trading_day_only() {
        for _ in 0..14 {
            if !is_weekend_utc(next, offset) {
                break;
            }
            let wall = next + i64::from(offset) * 1000;
            next = wall_to_utc_ms(
                wall.div_euclid(86_400_000) * 86_400_000 + 86_400_000,
                offset,
            );
        }
        if is_weekend_utc(next, offset) {
            return None;
        }
    }

    // activeHours：窗口外推到下一合法槽。
    if let Some(ah) = schedule.active_hours() {
        next = apply_active_hours(ah, next, now_ms, offset, schedule.trading_day_only())?;
    }

    // valid 范围夹紧。
    if let Some(from) = valid_from {
        if let Some(f) = parse_at_ms(from) {
            if next < f {
                next = f;
            }
        }
    }
    if let Some(to) = valid_to {
        if let Some(t) = parse_at_ms(to) {
            if next > t {
                return None;
            }
        }
    }
    if next <= now_ms && !matches!(schedule, Schedule::At { .. }) {
        // every/cron 若仍不大于 now（stagger/窗口取整导致），往后顺延一分钟兜底。
        next = now_ms + 60_000;
    }
    Some(next)
}

fn apply_active_hours(
    ah: &ActiveHours,
    mut next: i64,
    now_ms: i64,
    offset_secs: i32,
    trading_day_only: bool,
) -> Option<i64> {
    let (sh, sm) = parse_hhmm(&ah.start)?;
    let (eh, em) = parse_hhmm(&ah.end)?;
    if (sh, sm) > (eh, em) {
        // 本期禁跨日：配置非法则视为无下次（调用方记 invalid）。
        return None;
    }
    // 最多向后找 14 天的窗口。
    for day in 0..14 {
        let start = wall_day_start_utc(day, now_ms, offset_secs, sh, sm);
        let end = wall_day_start_utc(day, now_ms, offset_secs, eh, em);
        if trading_day_only && is_weekend_utc(start, offset_secs) {
            continue;
        }
        if next <= end && now_ms <= end {
            if next < start {
                next = start;
            }
            if next >= start && next <= end {
                return Some(next);
            }
        }
        if now_ms < start {
            return Some(start);
        }
    }
    None
}

/// 执行时刻闸门：窗口外 / 休市日返回原因（调度器记 `skipped`，不拉起执行）。
/// `tradingDayOnly` 此处仍保留双休日快筛；`scheduler` 对交易任务会先走 WarrenQ 日历精确判断，
/// 通过后再调 `active_hours_gate_reason`，避免调休上班日被快筛误拦。
pub fn gate_reason(schedule: &Schedule, now_ms: i64) -> Option<String> {
    let offset = resolve_offset_secs(
        match schedule {
            Schedule::Cron { tz, .. } => tz.as_deref(),
            _ => schedule.active_hours().and_then(|a| a.timezone.as_deref()),
        },
        now_ms,
    );
    if schedule.trading_day_only() && is_weekend_utc(now_ms, offset) {
        return Some("交易日闸门: 今日为双休日，跳过执行（日历未命中时兜底）".to_string());
    }
    active_hours_gate_reason(schedule, now_ms)
}

/// 仅监控时段闸门（交易日已由日历精确判断后复用）。
pub fn active_hours_gate_reason(schedule: &Schedule, now_ms: i64) -> Option<String> {
    let offset = resolve_offset_secs(
        match schedule {
            Schedule::Cron { tz, .. } => tz.as_deref(),
            _ => schedule.active_hours().and_then(|a| a.timezone.as_deref()),
        },
        now_ms,
    );
    if let Some(ah) = schedule.active_hours() {
        let (sh, sm) = parse_hhmm(&ah.start).unwrap_or((0, 0));
        let (eh, em) = parse_hhmm(&ah.end).unwrap_or((23, 59));
        let wall = now_ms + i64::from(offset) * 1000;
        let ms_of_day = wall.rem_euclid(86_400_000);
        let cur = (ms_of_day / 3_600_000) as u32 * 60 + ((ms_of_day % 3_600_000) / 60_000) as u32;
        let lo = sh * 60 + sm;
        let hi = eh * 60 + em;
        if cur < lo || cur > hi {
            return Some("监控时段: 当前时间不在监控时段内".to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::super::types::MonitorMode;
    use super::*;

    fn check(ok: bool, msg: &str) {
        if !ok {
            panic!("assertion failed: {msg}");
        }
    }

    #[test]
    fn every_anchor_steps() {
        let s = Schedule::Every {
            every_ms: 60_000,
            anchor_ms: Some(1_000_000),
            weekdays: None,
            mode: MonitorMode::Regular,
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        check(
            compute_next_run(&s, 1_000_000, 1_000_000, None, None) == Some(1_060_000),
            "every next step",
        );
        check(
            compute_next_run(&s, 1_000_000, 500_000, None, None) == Some(1_000_000),
            "every before anchor",
        );
    }

    #[test]
    fn at_past_is_none() {
        let s = Schedule::At {
            at: "2000-01-01T00:00:00Z".to_string(),
            mode: MonitorMode::Regular,
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        check(
            compute_next_run(&s, 0, now_ms(), None, None).is_none(),
            "past at",
        );
    }

    #[test]
    fn cron_every_minute_next() {
        let s = Schedule::Cron {
            expr: "* * * * *".to_string(),
            tz: Some("UTC".to_string()),
            stagger_ms: None,
            mode: MonitorMode::Monitor,
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        // 2026-01-01T00:00:30Z → 下一分钟整点。
        let now = 1_767_225_630_000;
        let next = compute_next_run(&s, now, now, None, None);
        check(next == Some(1_767_225_660_000), "cron * * * * *");
    }

    #[test]
    fn cron_bad_expr_is_none() {
        let s = Schedule::Cron {
            expr: "not a cron".to_string(),
            tz: None,
            stagger_ms: None,
            mode: MonitorMode::Regular,
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        check(
            compute_next_run(&s, 0, 1_000_000, None, None).is_none(),
            "bad expr",
        );
    }
}
