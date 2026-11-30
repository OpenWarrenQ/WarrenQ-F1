// 桌面外壳（Tauri）窗口控制复用件：AppHeader 与登录页极简标题栏共用同一份实现。
// - `isDesktopShell()` 检测 `window.__TAURI_INTERNALS__`，浏览器模式恒 false；
// - `runWindowAction()` 走 Tauri 注入的 `invoke`，不引 `@tauri-apps/api` 依赖；
// - `WindowControls()` 只在桌面模式渲染，浏览器模式返回 null（调用方可无条件装配）。
import "./app-header.css";

/** Tauri 2 注入的全局句柄（未引入 Tauri 时为 undefined）。 */
function tauriInternals(): Record<string, unknown> | null {
  if (typeof window === "undefined") return null;
  const holder = window as unknown as Record<string, unknown>;
  const internals = holder.__TAURI_INTERNALS__;
  return internals && typeof internals === "object" ? (internals as Record<string, unknown>) : null;
}

/** 是否运行在桌面外壳里（浏览器模式恒 false）。 */
export function isDesktopShell(): boolean {
  return tauriInternals() != null;
}

/**
 * 桌面模式窗口控制：走 Tauri 注入的 `invoke`（不引 `@tauri-apps/api` 依赖）。
 * 命令名必须与 Tauri 2 核心里程一致（snake_case，见 `plugin:window|toggle_maximize`）；
 * 权限见 `src-tauri/capabilities/default.json`（`core:window:allow-*`）。
 * 浏览器模式或未注入时静默返回，调用方无需分支。
 */
const WINDOW_COMMANDS = {
  minimize: "plugin:window|minimize",
  toggleMaximize: "plugin:window|toggle_maximize",
  close: "plugin:window|close",
} as const;

export function runWindowAction(action: keyof typeof WINDOW_COMMANDS): void {
  const internals = tauriInternals();
  const invoke = internals?.invoke;
  if (typeof invoke !== "function") return;
  const metadata = internals?.metadata as Record<string, unknown> | undefined;
  const currentWindow = metadata?.currentWindow as Record<string, unknown> | undefined;
  const label = typeof currentWindow?.label === "string" ? currentWindow.label : "main";
  void Promise.resolve(
    (invoke as (cmd: string, args: unknown) => unknown)(WINDOW_COMMANDS[action], { label }),
  ).catch(() => undefined);
}

/** 窗口控制图标（10×10 描边，静态白名单，不渲染外部字符串）。 */
const WINDOW_MARKS = {
  minimize: `<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1 5H9" stroke="#1E1F1F" stroke-width="1.2" stroke-linecap="round"/></svg>`,
  toggleMaximize: `<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1.5" y="1.5" width="7" height="7" rx="1" stroke="#1E1F1F" stroke-width="1.2"/></svg>`,
  close: `<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1.6 1.6L8.4 8.4M8.4 1.6L1.6 8.4" stroke="#1E1F1F" stroke-width="1.2" stroke-linecap="round"/></svg>`,
} as const;

/** 桌面窗口三按钮（最小化/最大化-还原/关闭）；非桌面模式返回 null。 */
export function WindowControls({ canMaximize = true }: { canMaximize?: boolean }) {
  if (!isDesktopShell()) return null;
  return (
    <div className="app-header__win" aria-label="窗口控制">
      <button
        type="button"
        className="app-header__win-btn"
        aria-label="最小化"
        onClick={() => runWindowAction("minimize")}
        dangerouslySetInnerHTML={{ __html: WINDOW_MARKS.minimize }}
      />
      {canMaximize && (
        <button
          type="button"
          className="app-header__win-btn"
          aria-label="最大化/还原"
          onClick={() => runWindowAction("toggleMaximize")}
          dangerouslySetInnerHTML={{ __html: WINDOW_MARKS.toggleMaximize }}
        />
      )}
      <button
        type="button"
        className="app-header__win-btn app-header__win-btn--close"
        aria-label="关闭窗口"
        onClick={() => runWindowAction("close")}
        dangerouslySetInnerHTML={{ __html: WINDOW_MARKS.close }}
      />
    </div>
  );
}
