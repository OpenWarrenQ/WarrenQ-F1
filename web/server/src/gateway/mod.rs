//! 网关边缘层：WS 对泵 + 前端分发 + dev 自拉起。
//!
//! - `proxy`：`/rpc` 与 `/__vite_hmr` 共用的 WS 双向对泵
//! - `frontend`：prod 托管 `dist/`，dev 反向代理到 Vite（含 HMR 专线）
//! - `dev`：`--dev` 下自动拉起 `pnpm dev` 子进程
//! - `upstream`：公用上游 app-server WS 小客户端（非浏览器透传场景，如标题生成）

pub mod dev;
pub mod frontend;
pub mod mcp_bridge;
pub mod proxy;
pub mod upstream;
