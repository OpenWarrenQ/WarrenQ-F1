//! 健康检查：`GET /healthz` / `GET /readyz`。

/// `GET /healthz` / `GET /readyz`。
pub async fn healthz() -> &'static str {
    "ok"
}
