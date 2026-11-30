use codex_http_client::Request;
use codex_http_client::RetryAfter;
use codex_http_client::TransportError;
use rand::Rng;
use std::future::Future;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    pub max_attempts: u64,
    pub base_delay: Duration,
    pub retry_on: RetryOn,
}

#[derive(Debug, Clone)]
pub struct RetryOn {
    pub retry_429: bool,
    pub retry_5xx: bool,
    pub retry_transport: bool,
}

impl RetryOn {
    pub fn should_retry(&self, err: &TransportError, attempt: u64, max_attempts: u64) -> bool {
        if attempt >= max_attempts {
            return false;
        }
        match err {
            TransportError::Http { status, body, .. } => {
                // 终态业务错误（欠费 code=100019 / 余额不足）可能挂在任意状态码上：
                // 重试只会耗尽预算并把原始载荷丢成笼统的 RetryLimit，命中即不重试。
                if body.as_deref().is_some_and(is_terminal_business_body) {
                    return false;
                }
                (self.retry_429 && status.as_u16() == 429)
                    || (self.retry_5xx && status.is_server_error())
            }
            TransportError::Timeout
            | TransportError::Connection(_)
            | TransportError::Network(_) => self.retry_transport,
            TransportError::Build(_)
            | TransportError::RetryLimit
            | TransportError::Policy(_)
            | TransportError::ResponseTooLarge { .. } => false,
        }
    }
}

/// 判定错误 body 是否为**不可重试**的业务载荷（欠费 `100019` / 会话失效 `20002`）。
///
/// 只认结构化特征：JSON 字段 `code` 恰为 `100019` / `20002`，或明确的中文/英文短语；
/// **不做裸数字子串匹配**（金融数据里的注册资本/统一社会信用代码会误伤）。
/// 上游文案由 `codex-api` 侧统一解析成用户提示，这里只负责阻止重试。
fn is_terminal_business_body(body: &str) -> bool {
    const MAX_SCAN_BYTES: usize = 8 * 1024;
    // 只扫描头部，防止超大诊断 body 带来的额外开销。
    let head = &body[..body.len().min(MAX_SCAN_BYTES)];
    if head.contains("余额不足") || head.contains("聚粒不足") || head.contains("token失效") {
        return true;
    }
    // 归一化空白，覆盖 `"code": 100019` / `"code" :"100019"` 等写法。
    let compact: String = head
        .chars()
        .filter(|c| !c.is_whitespace())
        .take(MAX_SCAN_BYTES)
        .collect();
    [
        "\"code\":100019",
        "\"code\":\"100019\"",
        "\"code\":20002",
        "\"code\":\"20002\"",
    ]
    .iter()
    .any(|needle| compact.contains(needle))
}

pub fn backoff(base: Duration, attempt: u64) -> Duration {
    if attempt == 0 {
        return base;
    }
    let exp = 2u64.saturating_pow(attempt as u32 - 1);
    let millis = base.as_millis() as u64;
    let raw = millis.saturating_mul(exp);
    let jitter: f64 = rand::rng().random_range(0.9..1.1);
    Duration::from_millis((raw as f64 * jitter) as u64)
}

/// Identifies a retry path and its associated trace-event layer.
#[derive(Debug, Clone, Copy)]
pub enum RetryOperation {
    HttpRequest,
    Sampling,
    RemoteCompactionV2,
}

/// Emits retry telemetry at the caller's source location without adding it to normal OTEL logs.
#[macro_export]
macro_rules! record_retry {
    ($attempt:expr, $delay:expr, $operation:expr $(,)?) => {{
        let (layer, operation) = match $operation {
            $crate::RetryOperation::HttpRequest => ("http", "request"),
            $crate::RetryOperation::Sampling => ("stream", "sampling"),
            $crate::RetryOperation::RemoteCompactionV2 => ("stream", "remote_compaction_v2"),
        };

        ::tracing::event!(
            target: "codex_otel.trace_safe",
            ::tracing::Level::TRACE,
            event.name = "codex.retry",
            retry.attempt = $attempt,
            retry.delay_ms = ($delay).as_millis() as u64,
            retry.layer = layer,
            retry.operation = operation,
        );
    }};
}

pub async fn run_with_retry<T, F, Fut>(
    policy: RetryPolicy,
    mut make_req: impl FnMut() -> Request,
    op: F,
) -> Result<T, TransportError>
where
    F: Fn(Request, u64) -> Fut,
    Fut: Future<Output = Result<T, TransportError>>,
{
    for attempt in 0..=policy.max_attempts {
        let req = make_req();
        match op(req, attempt).await {
            Ok(resp) => return Ok(resp),
            Err(err)
                if policy
                    .retry_on
                    .should_retry(&err, attempt, policy.max_attempts) =>
            {
                let retry_attempt = attempt + 1;
                let retry_after = err.retry_after();
                let delay = retry_after
                    .map(RetryAfter::remaining_delay)
                    .unwrap_or_else(|| backoff(policy.base_delay, retry_attempt));
                crate::record_retry!(retry_attempt, delay, RetryOperation::HttpRequest);
                if let Some(retry_after) = retry_after {
                    tokio::time::sleep_until(retry_after.deadline()).await;
                } else {
                    tokio::time::sleep(delay).await;
                }
            }
            Err(err) => return Err(err),
        }
    }
    Err(TransportError::RetryLimit)
}
