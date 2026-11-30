// 桌面外壳（Tauri 2）IPC 桥：只走注入的 `window.__TAURI_INTERNALS__.invoke`，
// 不引 `@tauri-apps/api` 依赖（口径与 `features/shell/WindowControls.tsx` 一致）。
//
// 为什么需要：
// - 拖放：Tauri 在 Windows 上用 wry 自己的 `IDropTarget` 接管了 WebView2 拖放并关闭了
//   `SetAllowExternalDrop`，页面 HTML5 `drop` 拿不到可用 `DataTransfer`；真实路径只通过
//   `tauri://drag-drop` 事件（payload.paths）送进来，必须用事件监听取。
// - 粘贴：WebView2 里 `clipboardData.files[].path` 不存在，只能壳侧读 `CF_HDROP`。
//
// 事件监听口径：官方 guest-js 用 `transformCallback(handler)` 注册回调 + `plugin:event|listen`
// 注册监听，这里照同样三步走（不引依赖，命令名与 Tauri 2 内部实现保持一致）。

/** Tauri 注入的 invoke 签名。 */
type TauriInvokeFn = (cmd: string, args?: unknown) => Promise<unknown>;
/** Tauri 注入的回调注册函数（`window.__TAURI_INTERNALS__.transformCallback`）。 */
type TauriTransformCallbackFn = (handler: (payload: unknown) => void) => number;

/** Tauri 注入句柄（浏览器模式为 undefined）。 */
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

/** 取注入的 invoke；浏览器模式或未注入时返回 null。 */
export function desktopInvoke(): TauriInvokeFn | null {
  const internals = tauriInternals();
  const invoke = internals?.invoke;
  return typeof invoke === "function" ? (invoke as TauriInvokeFn) : null;
}

export function setMainWindowMode(mode: "login" | "workspace"): void {
  void desktopInvoke()?.("set_main_window_mode", { mode }).catch((error) => {
    console.error("Desktop window mode change failed", error);
  });
}

/** 真实路径文件条目（壳侧 `PathInfo`，字段 camelCase）。 */
export interface DesktopPathInfo {
  path: string;
  name: string;
  isDirectory: boolean;
}

/** 逐条校验壳侧返回，形状不对的丢弃（不信任 IPC 边界数据）。 */
function normalizePathInfos(ret: unknown): DesktopPathInfo[] {
  if (!Array.isArray(ret)) return [];
  const out: DesktopPathInfo[] = [];
  for (const item of ret) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const path = typeof rec.path === "string" ? rec.path : "";
    if (!path.trim()) continue;
    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name : path;
    out.push({ path, name, isDirectory: rec.isDirectory === true });
  }
  return out;
}

/**
 * 读取剪贴板里的文件列表（粘贴文件用）。
 *
 * 无文件（粘贴纯文本/截图）或非桌面模式返回空数组；异常一律吞成空数组，
 * 由调用方按“拿不到真实路径”提示。
 */
export async function readClipboardFiles(): Promise<DesktopPathInfo[]> {
  const invoke = desktopInvoke();
  if (!invoke) return [];
  try {
    return normalizePathInfos(await invoke("read_clipboard_files"));
  } catch {
    return [];
  }
}

/**
 * 把剪贴板里的截图落盘到 `<workspaceDir>/.agent/tmp/paste-<日期>/`（截图的唯一出路）。
 *
 * 截图（PrintScreen / Win+Shift+S / 微信）剪贴板里只有位图、没有文件路径，`CF_HDROP`
 * 为空，前端也拿不到 `File.path`；只能由壳读 `PNG`/`CF_DIB` 写盘再回传路径。
 * 失败时把壳给的中文原因原样带回（例如「未选择工作区」「剪贴板里没有图片」）。
 */
export async function saveClipboardImage(
  workspaceDir: string,
): Promise<SaveClipboardImageResult> {
  const invoke = desktopInvoke();
  if (!invoke) return { ok: false, message: "当前环境不是桌面端，无法保存截图" };
  const dir = workspaceDir.trim();
  if (!dir) return { ok: false, message: "未选择工作区，无法保存截图" };
  try {
    const ret = await invoke("save_clipboard_image", { workspaceDir: dir });
    const info = normalizePathInfos([ret])[0];
    if (!info) return { ok: false, message: "截图保存失败（壳未返回文件路径）" };
    return { ok: true, info };
  } catch (err) {
    return { ok: false, message: errorText(err, "截图保存失败") };
  }
}

/** 把 IPC 抛出的错误转成可读文案（Tauri 的 `Result::Err` 是裸字符串）。 */
function errorText(err: unknown, fallback: string): string {
  if (typeof err === "string") return err.trim() || fallback;
  if (err instanceof Error) return err.message.trim() || fallback;
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    const message = typeof rec.message === "string" ? rec.message.trim() : "";
    if (message) return message;
  }
  return fallback;
}

/** `saveClipboardImage` 的结果：成功带回 `PathInfo`，失败带回展示用文案。 */
export type SaveClipboardImageResult =
  | { ok: true; info: DesktopPathInfo }
  | { ok: false; message: string };

/**
 * 把拖放事件给的绝对路径补成 `{path,name,isDirectory}`（拖放用）。
 *
 * 路径本身由 Tauri 从 `CF_HDROP` 解好；这里只补末段名与目录标记。
 */
export async function readPathsInfo(paths: string[]): Promise<DesktopPathInfo[]> {
  const invoke = desktopInvoke();
  if (!invoke) return [];
  const cleaned = paths.filter((p) => typeof p === "string" && p.trim());
  if (cleaned.length === 0) return [];
  try {
    return normalizePathInfos(await invoke("read_paths_info", { paths: cleaned }));
  } catch {
    // 壳侧失败时退化成“只有路径”最小信息，仍能插入 file-card（不静默丢弃用户拖入的文件）。
    return cleaned.map((path) => ({
      path,
      name: path,
      isDirectory: false,
    }));
  }
}

/** `tauri://drag-drop` 事件 payload（Tauri 2 `DragDropPayload`）。 */
export interface TauriDragDropPayload {
  /** 真实绝对路径；`drag-over` 时缺省。 */
  paths?: string[];
  /** 释放点物理像素坐标；按 `devicePixelRatio` 换算成 CSS 像素再命中测试。 */
  position?: { x: number; y: number };
}

/**
 * 订阅 `tauri://drag-drop`（文件被拖入并释放）。
 *
 * `position` 是**物理像素**，除以 `window.devicePixelRatio` 才是 CSS 坐标
 * （`document.elementFromPoint` 用的是 CSS 坐标）；不换算在 125%/150% 缩放下会整体偏移。
 *
 * 返回取消订阅函数；非桌面模式返回 no-op。
 */
export function onTauriDragDrop(
  handler: (payload: TauriDragDropPayload) => void,
): () => void {
  const internals = tauriInternals();
  const invoke = desktopInvoke();
  const transform = internals?.transformCallback;
  if (!invoke || typeof transform !== "function") return () => undefined;

  const eventName = "tauri://drag-drop";
  // transformCallback 返回数字 id；运行期回调由 Tauri 反查该 id。
  const handlerId = (transform as TauriTransformCallbackFn)((raw) => {
    if (!raw || typeof raw !== "object") return;
    const rec = raw as Record<string, unknown>;
    const payload = rec.payload;
    if (!payload || typeof payload !== "object") return;
    const body = payload as Record<string, unknown>;
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : [];
    const pos = body.position;
    const position =
      pos && typeof pos === "object"
        ? {
            x: Number((pos as Record<string, unknown>).x) || 0,
            y: Number((pos as Record<string, unknown>).y) || 0,
          }
        : undefined;
    handler({ paths, position });
  });

  let eventId: number | null = null;
  let cancelled = false;
  void invoke("plugin:event|listen", {
    event: eventName,
    target: { kind: "Any" },
    handler: handlerId,
  })
    .then((id) => {
      const parsed = typeof id === "number" ? id : Number(id);
      if (cancelled) {
        // 订阅还没登记成功就被取消：立刻退订，避免遗留监听。
        if (Number.isFinite(parsed)) {
          void invoke("plugin:event|unlisten", { event: eventName, eventId: parsed }).catch(
            () => undefined,
          );
        }
        return;
      }
      eventId = Number.isFinite(parsed) ? parsed : null;
    })
    .catch(() => undefined);

  return () => {
    cancelled = true;
    unregisterCallback(internals, handlerId);
    if (eventId != null) {
      void invoke("plugin:event|unlisten", { event: eventName, eventId }).catch(() => undefined);
    }
  };
}

/** 释放 transformCallback 注册的回调（对齐 guest-js 的 `unregisterCallback`）。 */
function unregisterCallback(internals: Record<string, unknown> | null, id: number): void {
  const release = internals?.unregisterCallback;
  if (typeof release !== "function") return;
  try {
    (release as (callbackId: number) => void)(id);
  } catch {
    // 忽略：进程重启后回调表可能已清空。
  }
}
