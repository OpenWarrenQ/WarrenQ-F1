//! 聚粒不足识别单测：正例（code/中英文文案）+ 反例（金融数据里的 100019 子串）。

use super::INSUFFICIENT_BALANCE_FALLBACK_COPY;
use super::insufficient_balance_message_from_raw;
use pretty_assertions::assert_eq;

#[test]
fn detects_gateway_business_code_forms() {
    for raw in [
        r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#,
        r#"{"code":"100019","message":"余额不足"}"#,
        r#"{"code":100019}"#,
        r#"{"error":{"code":100019,"message":"余额不足"}}"#,
        r#"{"errors":[{"code":100019,"message":"余额不足"}]}"#,
    ] {
        assert!(
            insufficient_balance_message_from_raw(raw).is_some(),
            "should detect insufficient balance: {raw}"
        );
    }
}

#[test]
fn detects_chinese_and_english_copy_without_code() {
    for raw in [
        r#"{"code":0,"message":"聚粒不足，请充值"}"#,
        r#"{"code":402,"message":"insufficient balance, please recharge"}"#,
        "余额不足,请及时充值",
    ] {
        assert!(
            insufficient_balance_message_from_raw(raw).is_some(),
            "should detect insufficient balance: {raw}"
        );
    }
}

#[test]
fn keeps_upstream_chinese_copy_verbatim() {
    assert_eq!(
        insufficient_balance_message_from_raw(
            r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#
        ),
        Some("余额不足,请及时充值".to_string())
    );
}

#[test]
fn composes_fallback_copy_for_non_chinese_upstream() {
    assert_eq!(
        insufficient_balance_message_from_raw(
            r#"{"code":100019,"message":"insufficient balance"}"#
        ),
        Some(format!(
            "{INSUFFICIENT_BALANCE_FALLBACK_COPY}（上游：insufficient balance）"
        ))
    );
    assert_eq!(
        insufficient_balance_message_from_raw(r#"{"code":100019}"#),
        Some(INSUFFICIENT_BALANCE_FALLBACK_COPY.to_string())
    );
}

#[test]
fn rejects_financial_data_with_bare_code_substring() {
    // 工商/金融数据里 100019 作为普通数值出现时不能误判为欠费。
    for raw in [
        r#"{"code":0,"data":{"regCapital":100019,"creditCode":"913100001000191234"}}"#,
        r#"{"message":"注册资本 100019 万元","data":"91310000100019"}"#,
        "注册资本 100019 万元",
        r#"{"type":"response.completed","response":{"id":"resp1"}}"#,
        r#"{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}"#,
        "",
    ] {
        assert!(
            insufficient_balance_message_from_raw(raw).is_none(),
            "should not detect insufficient balance: {raw}"
        );
    }
}

/// 传输层重试策略：欠费 body 即使挂在可重试状态码（5xx/429）上也不得重试，
/// 否则会耗尽预算并把原始载荷丢成笼统的 `RetryLimit`。
#[test]
fn transport_retry_skips_terminal_business_body() {
    let retry_on = codex_client::RetryOn {
        retry_429: true,
        retry_5xx: true,
        retry_transport: true,
    };
    let http_error = |status: http::StatusCode, body: &str| codex_client::TransportError::Http {
        status,
        url: None,
        headers: None,
        body: Some(body.to_string()),
        retry_after: None,
    };

    // 欠费/会话失效载荷：不可重试（number / string 两种编码 + 中文文案）。
    for body in [
        r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#,
        r#"{"code": "100019", "message": "充值后可继续"}"#,
        r#"{"code":500,"message":"聚粒不足"}"#,
        r#"{"success":false,"code":20002,"message":"token失效"}"#,
        r#"{"code": "20002", "message": "重新登录"}"#,
    ] {
        assert!(
            !retry_on.should_retry(&http_error(http::StatusCode::BAD_GATEWAY, body), 0, 4),
            "insufficient balance body must not be retried: {body}"
        );
    }

    // 普通 5xx / 429 仍按原策略重试。
    assert!(retry_on.should_retry(
        &http_error(http::StatusCode::BAD_GATEWAY, r#"{"code":500,"message":"boom"}"#),
        0,
        4
    ));
    assert!(retry_on.should_retry(
        &http_error(http::StatusCode::TOO_MANY_REQUESTS, r#"{"message":"slow down"}"#),
        0,
        4
    ));

    // 反例：金融数据里的裸 100019 不触发终态（避免误伤真实重试）。
    assert!(retry_on.should_retry(
        &http_error(
            http::StatusCode::BAD_GATEWAY,
            r#"{"code":500,"data":{"regCapital":100019}}"#
        ),
        0,
        4
    ));
}
