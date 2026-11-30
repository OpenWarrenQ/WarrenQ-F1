use crate::auth::SharedAuthProvider;
use crate::common::ResponseStream;
use crate::common::ResponsesApiRequest;
use crate::endpoint::session::EndpointSession;
use crate::error::ApiError;
use crate::provider::Provider;
use crate::requests::Compression;
use crate::requests::headers::build_session_headers;
use crate::requests::headers::insert_header;
use crate::requests::headers::subagent_header;
use crate::sse::spawn_response_stream;
use crate::telemetry::SseTelemetry;
use codex_client::EncodedJsonBody;
use codex_client::HttpTransport;
use codex_client::RequestCompression;
use codex_client::RequestTelemetry;
use codex_protocol::protocol::SessionSource;
use futures::StreamExt;
use http::HeaderMap;
use http::HeaderValue;
use http::Method;
use serde_json::Value;
use std::sync::Arc;
use std::sync::OnceLock;
use tracing::instrument;

pub struct ResponsesClient<T: HttpTransport> {
    session: EndpointSession<T>,
    sse_telemetry: Option<Arc<dyn SseTelemetry>>,
}

#[derive(Default)]
pub struct ResponsesOptions {
    pub session_id: Option<String>,
    pub thread_id: Option<String>,
    pub session_source: Option<SessionSource>,
    pub extra_headers: HeaderMap,
    pub compression: Compression,
    pub turn_state: Option<Arc<OnceLock<String>>>,
}

impl<T: HttpTransport> ResponsesClient<T> {
    pub fn new(transport: T, provider: Provider, auth: SharedAuthProvider) -> Self {
        Self {
            session: EndpointSession::new(transport, provider, auth),
            sse_telemetry: None,
        }
    }

    pub fn with_telemetry(
        self,
        request: Option<Arc<dyn RequestTelemetry>>,
        sse: Option<Arc<dyn SseTelemetry>>,
    ) -> Self {
        Self {
            session: self.session.with_request_telemetry(request),
            sse_telemetry: sse,
        }
    }

    #[instrument(
        name = "responses.stream_request",
        level = "debug",
        skip_all,
        fields(
            transport = "responses_http",
            http.method = "POST",
            api.path = "/responses"
        )
    )]
    pub async fn stream_request(
        &self,
        request: ResponsesApiRequest,
        options: ResponsesOptions,
    ) -> Result<ResponseStream, ApiError> {
        let ResponsesOptions {
            session_id,
            thread_id,
            session_source,
            extra_headers,
            compression,
            turn_state,
        } = options;
        let body = EncodedJsonBody::encode(&request)
            .map_err(|e| ApiError::Stream(format!("failed to encode responses request: {e}")))?;

        let mut headers = extra_headers;
        if let Some(ref thread_id) = thread_id {
            insert_header(&mut headers, "x-client-request-id", thread_id);
        }
        headers.extend(build_session_headers(session_id, thread_id));
        if let Some(subagent) = subagent_header(&session_source) {
            insert_header(&mut headers, "x-openai-subagent", &subagent);
        }

        self.stream_encoded(body, headers, compression, turn_state)
            .await
    }

    #[instrument(
        name = "responses.stream",
        level = "debug",
        skip_all,
        fields(
            transport = "responses_http",
            http.method = "POST",
            api.path = "/responses",
            turn.has_state = turn_state.is_some()
        )
    )]
    pub async fn stream(
        &self,
        body: Value,
        extra_headers: HeaderMap,
        compression: Compression,
        turn_state: Option<Arc<OnceLock<String>>>,
    ) -> Result<ResponseStream, ApiError> {
        let body = EncodedJsonBody::encode(&body)
            .map_err(|e| ApiError::Stream(format!("failed to encode responses request: {e}")))?;
        self.stream_encoded(body, extra_headers, compression, turn_state)
            .await
    }

    async fn stream_encoded(
        &self,
        body: EncodedJsonBody,
        extra_headers: HeaderMap,
        compression: Compression,
        turn_state: Option<Arc<OnceLock<String>>>,
    ) -> Result<ResponseStream, ApiError> {
        let request_compression = match compression {
            Compression::None => RequestCompression::None,
            Compression::Zstd => RequestCompression::Zstd,
        };

        let stream_response = self
            .session
            .stream_encoded_json_with(
                Method::POST,
                "/responses",
                extra_headers,
                Some(body),
                |req| {
                    req.headers.insert(
                        http::header::ACCEPT,
                        HeaderValue::from_static("text/event-stream"),
                    );
                    req.compression = request_compression;
                },
            )
            .await?;

        let stream_response = guard_non_sse_body(stream_response).await?;

        Ok(spawn_response_stream(
            stream_response,
            self.session.provider().stream_idle_timeout,
            self.sse_telemetry.clone(),
            turn_state,
        ))
    }
}

/// 非 SSE 响应体的兜底诊断上限（欠费载荷很短，64KB 足够）。
const NON_SSE_BODY_PEEK_BYTES: usize = 64 * 1024;
/// 非 SSE 响应体摘录进错误文案的上限（字符）。
const NON_SSE_BODY_EXCERPT_CHARS: usize = 300;
/// 缺 `content-type` 时判定 SSE 分帧所需的嗅探字节数。
const SSE_SNIFF_BYTES: usize = 32;
/// SSE 分帧的合法行首（`field: value` / 注释行）。
const SSE_FIELD_PREFIXES: [&str; 5] = ["data:", "event:", "id:", "retry:", ":"];

/// `content-type` 显式声明：`Some(true)` = SSE，`Some(false)` = 非 SSE，`None` = 缺头。
fn declares_event_stream(headers: &HeaderMap) -> Option<bool> {
    headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_ascii_lowercase().contains("text/event-stream"))
}

/// 缺 `content-type` 时按内容嗅探是否 SSE 分帧（兼容剥头的网关/代理）。
fn looks_like_sse(prefix: &[u8]) -> bool {
    let text = String::from_utf8_lossy(prefix);
    let trimmed = text.trim_start_matches(['\u{feff}', ' ', '\t', '\r', '\n']);
    SSE_FIELD_PREFIXES
        .iter()
        .any(|marker| trimmed.starts_with(marker))
}

/// 200 + 非 SSE 的响应体不会产生任何 SSE 事件，最终只会落成
/// "stream closed before response.completed"（被当成可重试断流）。
/// 这里先判断响应体裁剪：欠费 → 终态 `ApiError::InsufficientBalance`；
/// 其它 → 带上 body 摘录的流错误，便于定位（不再静默重连）。
///
/// 缺 `content-type` 时先嗅探前若干字节：像 SSE 就把读到的片段原样接回流里（保持流式），
/// 否则按 body 归类 —— 避免剥头网关把欠费载荷伪装成“空流”。
async fn guard_non_sse_body(
    stream_response: codex_client::StreamResponse,
) -> Result<codex_client::StreamResponse, ApiError> {
    let codex_client::StreamResponse {
        status,
        headers,
        bytes,
    } = stream_response;
    let mut bytes = bytes;
    let mut prefix: Vec<u8> = Vec::new();

    match declares_event_stream(&headers) {
        Some(true) => {
            return Ok(codex_client::StreamResponse {
                status,
                headers,
                bytes,
            });
        }
        Some(false) => {}
        None => {
            // 嗅探到足够字节或流结束就定型，读到的片段之后原样回灌。
            while prefix.len() < SSE_SNIFF_BYTES {
                match bytes.next().await {
                    Some(Ok(chunk)) => {
                        prefix.extend_from_slice(&chunk);
                        if looks_like_sse(&prefix) {
                            // 读到的片段按单块回灌，后续仍按原流式消费（背压不变）。
                            let buffered = bytes::Bytes::from(std::mem::take(&mut prefix));
                            let head = futures::stream::once(async move {
                                Ok::<_, codex_client::TransportError>(buffered)
                            });
                            return Ok(codex_client::StreamResponse {
                                status,
                                headers,
                                bytes: Box::pin(head.chain(bytes)),
                            });
                        }
                    }
                    Some(Err(error)) => return Err(ApiError::Transport(error)),
                    None => break,
                }
            }
        }
    }

    let mut collected: Vec<u8> = prefix;
    while collected.len() < NON_SSE_BODY_PEEK_BYTES {
        match bytes.next().await {
            Some(Ok(chunk)) => collected.extend_from_slice(&chunk),
            Some(Err(error)) => return Err(ApiError::Transport(error)),
            None => break,
        }
    }
    let body = String::from_utf8_lossy(&collected);
    // 会话失效（200 包裹 `code=20002`）：终态，前端收到 unauthorized 后重新登录。
    if let Some(upstream) =
        crate::session_expired::session_expired_upstream_message_from_raw(&body)
    {
        return Err(ApiError::SessionExpired {
            message: crate::session_expired::session_expired_copy(Some(&upstream)),
        });
    }
    if let Some(message) =
        crate::insufficient_balance::insufficient_balance_message_from_raw(&body)
    {
        return Err(ApiError::InsufficientBalance { message });
    }
    let excerpt: String = body.trim().chars().take(NON_SSE_BODY_EXCERPT_CHARS).collect();
    Err(ApiError::Stream(format!(
        "unexpected {status} response body (content-type is not text/event-stream): {excerpt}"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytes::Bytes;
    use codex_client::StreamResponse;
    use futures::stream;
    use http::StatusCode;
    use pretty_assertions::assert_eq;

    fn stream_response(content_type: &str, body: &str) -> StreamResponse {
        let mut headers = HeaderMap::new();
        headers.insert(
            http::header::CONTENT_TYPE,
            HeaderValue::from_str(content_type).expect("content-type header"),
        );
        StreamResponse {
            status: StatusCode::OK,
            headers,
            bytes: Box::pin(stream::iter([Ok(Bytes::from(body.to_string()))])),
        }
    }

    /// 200 + JSON 欠费载荷（非 SSE）必须落成终态错误，而不是“空流”。
    #[tokio::test]
    async fn non_sse_insufficient_balance_body_is_terminal() {
        let error = guard_non_sse_body(stream_response(
            "application/json; charset=utf-8",
            r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#,
        ))
        .await
        .err()
        .expect("expected error");

        assert_eq!(
            error.to_string(),
            "余额不足,请及时充值".to_string()
        );
    }

    /// 其它非 SSE 载荷仍走流错误，但要带 body 摘录，便于定位（不再静默重连）。
    #[tokio::test]
    async fn non_sse_unknown_body_reports_excerpt() {
        let error = guard_non_sse_body(stream_response(
            "application/json",
            r#"{"code":500,"message":"额度校验失败"}"#,
        ))
        .await
        .err()
        .expect("expected error");

        let text = error.to_string();
        assert!(text.contains("unexpected 200 OK"), "unexpected text: {text}");
        assert!(text.contains("额度校验失败"), "missing excerpt: {text}");
    }

    /// SSE 响应直接透传，不预读 body（保持流式与背压不变）。
    #[tokio::test]
    async fn sse_response_passes_through() {
        let response = guard_non_sse_body(stream_response("text/event-stream", "data: {}\n\n"))
            .await
            .expect("sse passthrough");
        assert_eq!(response.status, StatusCode::OK);
    }
}

#[cfg(test)]
mod headerless_tests {
    use super::*;
    use bytes::Bytes;
    use codex_client::StreamResponse;
    use futures::stream;
    use http::StatusCode;
    use pretty_assertions::assert_eq;

    fn headerless(body: &str) -> StreamResponse {
        StreamResponse {
            status: StatusCode::OK,
            headers: HeaderMap::new(),
            bytes: Box::pin(stream::iter([Ok(Bytes::from(body.to_string()))])),
        }
    }

    /// 缺 content-type 但确实是 SSE：必须原样透传，且回灌后字节不丢。
    #[tokio::test]
    async fn headerless_sse_body_is_restored_intact() {
        let body = "event: response.output_text.delta\ndata: {\"type\":\"noop\"}\n\n";
        let response = guard_non_sse_body(headerless(body))
            .await
            .expect("headerless sse passthrough");

        let mut bytes = response.bytes;
        let mut collected = Vec::new();
        while let Some(chunk) = bytes.next().await {
            collected.extend_from_slice(&chunk.expect("chunk"));
        }
        assert_eq!(String::from_utf8(collected).expect("utf8"), body);
    }

    /// 缺 content-type 的鉴权失败 JSON：按会话失效上报（前端据此重登）。
    #[tokio::test]
    async fn headerless_session_expired_body_is_terminal() {
        let error = guard_non_sse_body(headerless(
            r#"{"success":false,"code":20002,"message":"token失效"}"#,
        ))
        .await
        .err()
        .expect("expected terminal error");

        assert!(
            error.to_string().contains("token失效"),
            "unexpected error text: {error}"
        );
    }

    /// 缺 content-type 的欠费 JSON：按终端错误上报，不能退化成空流重连。
    #[tokio::test]
    async fn headerless_insufficient_balance_body_is_terminal() {
        let error = guard_non_sse_body(headerless(
            r#"{"success":false,"code":100019,"message":"余额不足,请及时充值"}"#,
        ))
        .await
        .err()
        .expect("expected terminal error");

        assert_eq!(error.to_string(), "余额不足,请及时充值".to_string());
    }
}
