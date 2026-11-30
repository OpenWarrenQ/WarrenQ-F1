//! 会话失效识别单测：20002/token 文案正例 + 403 与普通错误反例。

use super::SESSION_EXPIRED_COPY;
use super::is_session_expired_status;
use super::session_expired_copy;
use super::session_expired_upstream_message_from_raw;
use pretty_assertions::assert_eq;

#[test]
fn detects_gateway_auth_code_forms() {
    for raw in [
        r#"{"success":false,"code":20002,"message":"token失效"}"#,
        r#"{"code":"20002","message":"token失效"}"#,
        r#"{"success":false,"code":20002}"#,
        r#"{"error":{"code":20002,"message":"token失效"}}"#,
        r#"{"errors":[{"code":20002,"message":"token失效"}]}"#,
    ] {
        assert!(
            session_expired_upstream_message_from_raw(raw).is_some(),
            "should detect session expiry: {raw}"
        );
    }
}

#[test]
fn detects_token_copy_without_code() {
    for raw in [
        r#"{"code":0,"message":"无效的token"}"#,
        r#"{"message":"Invalid Token"}"#,
        r#"{"error":{"message":"token expired"}}"#,
        "token失效",
    ] {
        assert!(
            session_expired_upstream_message_from_raw(raw).is_some(),
            "should detect session expiry: {raw}"
        );
    }
}

#[test]
fn keeps_upstream_message_for_diagnostics() {
    assert_eq!(
        session_expired_upstream_message_from_raw(
            r#"{"success":false,"code":20002,"message":"token失效"}"#
        ),
        Some("token失效".to_string())
    );
}

#[test]
fn rejects_other_errors() {
    for raw in [
        // 欠费不是登录失效（两套终态不能互相吞掉）。
        r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#,
        r#"{"code":500,"message":"额度校验失败"}"#,
        r#"{"code":20001,"message":"permission denied"}"#,
        // 裸 token 字样不能触发（避免误伤正常文本）。
        r#"{"message":"token 数量统计完成"}"#,
        r#"{"type":"response.completed","response":{"id":"resp1"}}"#,
        "",
    ] {
        assert!(
            session_expired_upstream_message_from_raw(raw).is_none(),
            "should not detect session expiry: {raw}"
        );
    }
}

#[test]
fn only_unauthorized_status_counts() {
    assert!(is_session_expired_status(http::StatusCode::UNAUTHORIZED));
    // 403 是权限/资源类错误：据此登出会把已登录用户误踢出去。
    assert!(!is_session_expired_status(http::StatusCode::FORBIDDEN));
    assert!(!is_session_expired_status(http::StatusCode::INTERNAL_SERVER_ERROR));
}

#[test]
fn user_copy_keeps_upstream_hint() {
    assert_eq!(
        session_expired_copy(Some("token失效")),
        format!("{SESSION_EXPIRED_COPY}（上游：token失效）")
    );
    assert_eq!(session_expired_copy(None), SESSION_EXPIRED_COPY.to_string());
    assert_eq!(
        session_expired_copy(Some("  ")),
        SESSION_EXPIRED_COPY.to_string()
    );
}
