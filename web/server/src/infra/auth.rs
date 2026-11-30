//! 鉴权钩子：默认关闭，配了 token 才开启。
//!
//! 后续要做登录/session/鉴权时往这里加：
//! - 把 `token` 换成 session 校验 / JWT 校验；
//! - 在 handlers 的 `/api/*` 入口统一调 [`AuthConfig::check`] 即可，
//!   `/healthz`、`/readyz`、静态和 HMR 保持放行。

use axum::http::{HeaderMap, StatusCode};

/// 可选 Bearer 鉴权。`token=None` 时全部放行（当前默认行为）。
#[derive(Debug, Clone, Default)]
pub struct AuthConfig {
    /// 期望的 Bearer token。
    pub token: Option<String>,
}

impl AuthConfig {
    /// 从 CLI/ENV 解析：空字符串视为未配置。
    pub fn new(token: Option<String>) -> Self {
        let token = token.and_then(|t| {
            let t = t.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
        Self { token }
    }

    /// 校验 `/api/*` 请求。未配置 token 直接放行。
    pub fn check(&self, headers: &HeaderMap) -> Result<(), StatusCode> {
        let Some(expected) = self.token.as_deref() else {
            return Ok(());
        };
        let got = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let bearer = got.strip_prefix("Bearer ").unwrap_or("");
        // 固定时间比较足够小表场景；后续换 session/JWT 时改这里即可。
        if subtle_equal(bearer, expected) {
            Ok(())
        } else {
            Err(StatusCode::UNAUTHORIZED)
        }
    }
}

/// 常量时间字符串比较，避免 token 长度/前缀侧信道（小表场景够用）。
pub(crate) fn subtle_equal(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}
