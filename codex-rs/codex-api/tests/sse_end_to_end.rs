#![allow(clippy::expect_used)]
use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use bytes::Bytes;
use codex_api::AuthProvider;
use codex_api::Compression;
use codex_api::Provider;
use codex_api::ResponseEvent;
use codex_api::ResponsesClient;
use codex_client::HttpTransport;
use codex_client::Request;
use codex_client::Response;
use codex_client::StreamResponse;
use codex_client::TransportError;
use codex_protocol::models::ResponseItem;
use futures::StreamExt;
use http::HeaderMap;
use http::StatusCode;
use pretty_assertions::assert_eq;
use serde_json::Value;

#[derive(Clone)]
struct FixtureSseTransport {
    body: String,
}

impl FixtureSseTransport {
    fn new(body: String) -> Self {
        Self { body }
    }
}

impl HttpTransport for FixtureSseTransport {
    async fn execute(&self, _req: Request) -> Result<Response, TransportError> {
        Err(TransportError::Build("execute should not run".to_string()))
    }

    async fn stream(&self, _req: Request) -> Result<StreamResponse, TransportError> {
        let stream = futures::stream::iter(vec![Ok::<Bytes, TransportError>(Bytes::from(
            self.body.clone(),
        ))]);
        Ok(StreamResponse {
            status: StatusCode::OK,
            headers: HeaderMap::new(),
            bytes: Box::pin(stream),
        })
    }
}

#[derive(Clone, Default)]
struct NoAuth;

impl AuthProvider for NoAuth {
    fn add_auth_headers(&self, _headers: &mut HeaderMap) {}
}

fn provider(name: &str) -> Provider {
    Provider {
        name: name.to_string(),
        base_url: "https://example.com/v1".to_string(),
        query_params: None,
        headers: HeaderMap::new(),
        retry: codex_api::RetryConfig {
            max_attempts: 1,
            base_delay: Duration::from_millis(1),
            retry_429: false,
            retry_5xx: false,
            retry_transport: true,
        },
        stream_idle_timeout: Duration::from_millis(50),
    }
}

fn build_responses_body(events: Vec<Value>) -> String {
    let mut body = String::new();
    for e in events {
        let kind = e
            .get("type")
            .and_then(|v| v.as_str())
            .expect("SSE fixture event should have a type");
        if e.as_object().map(|o| o.len() == 1).unwrap_or(false) {
            body.push_str(&format!("event: {kind}\n\n"));
        } else {
            body.push_str(&format!("event: {kind}\ndata: {e}\n\n"));
        }
    }
    body
}

#[tokio::test]
async fn responses_stream_parses_items_and_completed_end_to_end() -> Result<()> {
    let item1 = serde_json::json!({
        "type": "response.output_item.done",
        "item": {
            "type": "message",
            "role": "assistant",
            "content": [{"type": "output_text", "text": "Hello"}]
        }
    });

    let item2 = serde_json::json!({
        "type": "response.output_item.done",
        "item": {
            "type": "message",
            "role": "assistant",
            "content": [{"type": "output_text", "text": "World"}]
        }
    });

    let completed = serde_json::json!({
        "type": "response.completed",
        "response": {
            "id": "resp1",
            "usage_metadata": { "amount": "0.12345678901234567890" },
            "usage": {
                "input_tokens": 10,
                "output_tokens": 5,
                "total_tokens": 15,
                "extra": { "label": "example", "items": [0, null, true] },
                "codex_rollout_budget_units": 2.5
            }
        }
    });

    let expected_metadata = completed["response"]["usage"].clone();
    let body = build_responses_body(vec![item1, item2, completed]);
    let transport = FixtureSseTransport::new(body);
    let client = ResponsesClient::new(transport, provider("openai"), Arc::new(NoAuth));

    let mut stream = client
        .stream(
            serde_json::json!({"echo": true}),
            HeaderMap::new(),
            Compression::None,
            /*turn_state*/ None,
        )
        .await?;

    let mut events = Vec::new();
    while let Some(ev) = stream.next().await {
        events.push(ev?);
    }

    let events: Vec<ResponseEvent> = events
        .into_iter()
        .filter(|ev| !matches!(ev, ResponseEvent::RateLimits(_)))
        .collect();

    assert_eq!(events.len(), 3);

    match &events[0] {
        ResponseEvent::OutputItemDone(ResponseItem::Message { role, .. }) => {
            assert_eq!(role, "assistant");
        }
        other => panic!("unexpected first event: {other:?}"),
    }

    match &events[1] {
        ResponseEvent::OutputItemDone(ResponseItem::Message { role, .. }) => {
            assert_eq!(role, "assistant");
        }
        other => panic!("unexpected second event: {other:?}"),
    }

    match &events[2] {
        ResponseEvent::Completed {
            response_id,
            token_usage,
            usage_metadata,
            end_turn,
        } => {
            assert_eq!(response_id, "resp1");
            assert_eq!(
                usage_metadata,
                &Some(codex_protocol::ResponseUsageMetadata {
                    amount: Some("0.12345678901234567890".to_string()),
                    metadata: Some(expected_metadata),
                })
            );
            assert_eq!(
                token_usage.as_ref().map(|usage| usage.total_tokens),
                Some(15)
            );
            assert_eq!(
                token_usage
                    .as_ref()
                    .and_then(|usage| usage.codex_rollout_budget_units.as_ref())
                    .and_then(serde_json::Number::as_f64),
                Some(2.5)
            );
            assert!(end_turn.is_none());
        }
        other => panic!("unexpected third event: {other:?}"),
    }

    Ok(())
}

/// 计数 transport：统计真实发起的 stream 请求次数，用于证明“欠费不重连”。
#[derive(Clone)]
struct CountingBodyTransport {
    content_type: &'static str,
    body: String,
    calls: Arc<std::sync::atomic::AtomicUsize>,
}

impl HttpTransport for CountingBodyTransport {
    async fn execute(&self, _req: Request) -> Result<Response, TransportError> {
        Err(TransportError::Build("execute should not run".to_string()))
    }

    async fn stream(&self, _req: Request) -> Result<StreamResponse, TransportError> {
        self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let mut headers = HeaderMap::new();
        if !self.content_type.is_empty() {
            headers.insert(
                http::header::CONTENT_TYPE,
                http::HeaderValue::from_static(self.content_type),
            );
        }
        let stream = futures::stream::iter(vec![Ok::<Bytes, TransportError>(Bytes::from(
            self.body.clone(),
        ))]);
        Ok(StreamResponse {
            status: StatusCode::OK,
            headers,
            bytes: Box::pin(stream),
        })
    }
}

/// 200 + 非 SSE 的欠费 JSON：一次请求即终态，不重连。
#[tokio::test]
async fn insufficient_balance_json_body_is_terminal_without_reconnect() -> Result<()> {
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let transport = CountingBodyTransport {
        content_type: "application/json; charset=utf-8",
        body: r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#.to_string(),
        calls: Arc::clone(&calls),
    };
    let client = ResponsesClient::new(transport, provider("gildata"), Arc::new(NoAuth));

    let error = match client
        .stream(
            serde_json::json!({"echo": true}),
            HeaderMap::new(),
            Compression::None,
            /*turn_state*/ None,
        )
        .await
    {
        Ok(_) => panic!("insufficient balance must fail the request"),
        Err(error) => error,
    };

    assert_eq!(error.to_string(), "余额不足,请及时充值");
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    Ok(())
}

/// SSE 流内的欠费业务载荷（无 `type` 字段）：首个事件就是终态错误，不是“断流”。
#[tokio::test]
async fn insufficient_balance_sse_event_is_terminal_without_reconnect() -> Result<()> {
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let transport = CountingBodyTransport {
        content_type: "text/event-stream",
        body: "data: {\"success\":false,\"code\":100019,\"message\":\"余额不足,请及时充值\"}\n\n".to_string(),
        calls: Arc::clone(&calls),
    };
    let client = ResponsesClient::new(transport, provider("gildata"), Arc::new(NoAuth));

    let mut stream = client
        .stream(
            serde_json::json!({"echo": true}),
            HeaderMap::new(),
            Compression::None,
            /*turn_state*/ None,
        )
        .await?;

    // 头部事件（RateLimits 等）先过滤，只关注业务事件。
    let mut terminal = None;
    while let Some(event) = stream.next().await {
        match event {
            Ok(ResponseEvent::RateLimits(_)) => continue,
            Ok(other) => panic!("unexpected event before terminal error: {other:?}"),
            Err(error) => {
                terminal = Some(error);
                break;
            }
        }
    }
    let error = terminal.expect("terminal error expected");
    assert_eq!(error.to_string(), "余额不足,请及时充值");

    assert!(
        stream.next().await.is_none(),
        "stream must stop after the terminal error"
    );
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    Ok(())
}

/// 计数器 transport 的错误态版本：直接返回非 2xx + JSON body。
#[derive(Clone)]
struct CountingStatusTransport {
    status: StatusCode,
    body: String,
    calls: Arc<std::sync::atomic::AtomicUsize>,
}

impl HttpTransport for CountingStatusTransport {
    async fn execute(&self, _req: Request) -> Result<Response, TransportError> {
        Err(TransportError::Build("execute should not run".to_string()))
    }

    async fn stream(&self, _req: Request) -> Result<StreamResponse, TransportError> {
        self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Err(TransportError::Http {
            status: self.status,
            url: None,
            headers: Some(HeaderMap::from_iter([(
                http::header::CONTENT_TYPE,
                http::HeaderValue::from_static("application/json"),
            )])),
            body: Some(self.body.clone()),
            retry_after: None,
        })
    }
}

/// 网关鉴权失败（401 + `code=20002`）：一次请求即终态，且对外是 Unauthorized（前端据此重登）。
#[tokio::test]
async fn session_expired_401_is_terminal_unauthorized() -> Result<()> {
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let transport = CountingStatusTransport {
        status: StatusCode::UNAUTHORIZED,
        body: r#"{"success":false,"code":20002,"message":"token失效"}"#.to_string(),
        calls: Arc::clone(&calls),
    };
    // 允许 429/5xx 重试，证明“不重试”来自会话失效判定而非策略关闭。
    let mut provider = provider("gildata");
    provider.retry = codex_api::RetryConfig {
        max_attempts: 4,
        base_delay: Duration::from_millis(1),
        retry_429: true,
        retry_5xx: true,
        retry_transport: true,
    };
    let client = ResponsesClient::new(transport, provider, Arc::new(NoAuth));

    let error = match client
        .stream(
            serde_json::json!({"echo": true}),
            HeaderMap::new(),
            Compression::None,
            /*turn_state*/ None,
        )
        .await
    {
        Ok(_) => panic!("session expiry must fail the request"),
        Err(error) => error,
    };

    let codex_error = codex_api::map_api_error(error);
    assert_eq!(
        (
            codex_error.to_codex_protocol_error(),
            codex_error.retry_delay(/*retry_count*/ 1),
        ),
        (codex_protocol::protocol::CodexErrorInfo::Unauthorized, None)
    );
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    Ok(())
}

/// 403（权限/资源类）不得当会话失效：仍走原有 UnexpectedStatus，且不触发登出语义。
#[tokio::test]
async fn forbidden_is_not_treated_as_session_expired() -> Result<()> {
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let transport = CountingStatusTransport {
        status: StatusCode::FORBIDDEN,
        body: r#"{"code":20001,"message":"permission denied"}"#.to_string(),
        calls: Arc::clone(&calls),
    };
    let client = ResponsesClient::new(transport, provider("gildata"), Arc::new(NoAuth));

    let error = match client
        .stream(
            serde_json::json!({"echo": true}),
            HeaderMap::new(),
            Compression::None,
            /*turn_state*/ None,
        )
        .await
    {
        Ok(_) => panic!("403 must fail the request"),
        Err(error) => error,
    };

    let codex_error = codex_api::map_api_error(error);
    assert_ne!(
        codex_error.to_codex_protocol_error(),
        codex_protocol::protocol::CodexErrorInfo::Unauthorized,
        "403 must not be reported as unauthorized"
    );
    Ok(())
}
