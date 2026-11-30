// 静态页统一外开（隐私协议 + 渠道指南共用一套）。
// - 静态页放 `web/ui/public/`（如 `/agreement/*.html`、`/channels/*.html`），随 `dist/` 托管；
//   `ServeDir` 文件命中直回，不进 `HashRouter` / `RequireAuth`，未登录可看。
// - 浏览器开新标签页；桌面壳（Tauri）走 `opener` 调系统浏览器，不困在 WebView2 里。
// - 口径与 `features/shell/WindowControls.tsx` 一致：只走注入的 `invoke`，不引 `@tauri-apps/api`。
import { desktopInvoke, isDesktopShell } from "./tauriBridge";

/** 打开站内静态页：浏览器新标签页，壳里调系统浏览器（失败回退 `window.open`）。 */
export function openStaticPage(path: string): void {
  const url = path.startsWith("http")
    ? path
    : `${window.location.origin}${path.startsWith("/") ? path : `/${path}`}`;
  // 桌面壳（Tauri）：WebView2 内 window.open 会困在壳里，必须走 opener 插件调系统浏览器；
  // 浏览器模式或外调失败时回退 window.open（`opener:default` 已放行 open_url）。
  if (isDesktopShell()) {
    const invoke = desktopInvoke();
    if (invoke) {
      void invoke("plugin:opener|open_url", { url }).catch(() => {
        window.open(url, "_blank", "noopener,noreferrer");
      });
      return;
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
