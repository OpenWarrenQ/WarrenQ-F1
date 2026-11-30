// 本次对话产物卡片（对话下聚合区，B 方案：保留底部聚合，视觉向源靠）。
// 对标源 `ui/src/ui/chat-claw/grouped-render.ts:42-53` + `styles/chat/grouped.css:553-615`：
// - 结构 `div.chat-artifacts > div.chat-artifacts__title(任务产出) + div.chat-artifacts__list > div.chat-artifact-item(icon+name)`；
// - 样式原样拷源（48px/#E6E8EB/4px/hover#0080FF，icon 28px，name 14px/300px ellipsis）；
// - 交互整卡点击预览（`GET /api/media?path|url`），保留复制兜底，去掉多余预览/下载按钮；
//   桌面壳（`isDesktopShell()`）绝对路径改走 `plugin:opener|reveal_item_in_dir` 开文件夹并定位，失败回退原链。
// 数据源（三源合并去重）：`ChatMsg.images/files`（`api/items.ts:renderThreadItem` 透出，含
// `fileChange` 权威路径）+ agent 文本 markdown 链接兜底按 cwd 解析 + 后端
// `GET /api/workspaces/{id}/files/recent`（exec/JY 落盘兜底，绝对路径，后端已保证可预览）。
import { useEffect, useMemo, useState } from "react";
import type { ChatMsg, SessionFile } from "../../api/items";
import { toMediaUrl } from "../../shared/lib/mediaUrl";
import { getFileIconSvg } from "../composer/fileIcons";
import { isDesktopShell } from "../shell/AppHeader";
import { ImageViewer, type ViewerImageItem } from "./ImageViewer";
import "./session-files.css";

type TauriInvokeFn = (cmd: string, args: unknown) => Promise<unknown>;

function tauriInvoke(): TauriInvokeFn | null {
  if (typeof window === "undefined") return null;
  const holder = window as unknown as Record<string, unknown>;
  const internals = holder.__TAURI_INTERNALS__ as { invoke?: unknown } | undefined;
  if (!internals || typeof internals.invoke !== "function") return null;
  return internals.invoke as TauriInvokeFn;
}

/** 桌面壳：资源管理器定位文件（`opener:default` 已含 reveal 权限，参数与 guest-js 对齐 `{ paths }`）。 */
async function revealInDesktopShell(absPath: string): Promise<boolean> {
  const invoke = tauriInvoke();
  if (!invoke) return false;
  try {
    await invoke("plugin:opener|reveal_item_in_dir", { paths: [absPath] });
    return true;
  } catch {
    return false;
  }
}

export interface SessionArtifact {
  images: SessionFile[];
  files: SessionFile[];
}

function isAbsolutePathLike(p: string): boolean {
  const t = p.trim();
  if (!t) return false;
  if (/^[a-zA-Z]:[\\/]/.test(t)) return true;
  if (t.startsWith("\\\\")) return true;
  if (t.startsWith("/")) return true;
  return false;
}

function joinCwd(cwd: string, rel: string): string {
  const base = cwd.trim().replace(/[\\/]+$/, "");
  const r = rel.trim().replace(/^[\\/]+/, "").replace(/^\.\/+/, "").replace(/^\.\\+/, "");
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base}${sep}${r}`;
}

/** 相对路径按 cwd 解析为绝对路径，供 `/api/media?path=` 直链。 */
export function resolveArtifactPath(raw: string, cwd?: string): string {
  const t = (raw ?? "").trim();
  if (!t) return "";
  if (isAbsolutePathLike(t)) return t;
  if (t.startsWith("http://") || t.startsWith("https://")) return t;
  if (t.startsWith("data:") || t.startsWith("blob:")) return t;
  if (cwd && cwd.trim()) return joinCwd(cwd, t);
  return t;
}

function basenameOf(p: string): string {
  const t = p.replace(/\\/g, "/");
  const parts = t.split("/");
  return parts[parts.length - 1] || p;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i;

function isImagePathLike(p: string): boolean {
  return IMAGE_EXT_RE.test(p.trim());
}

/** 三源合并：历史/实时 `msgs` 优先，后端 `recentFiles`（绝对路径）补漏，去重上限 100。 */
export function mergeRecentArtifacts(
  base: SessionArtifact,
  recentFiles: SessionFile[] | undefined,
  cwd?: string,
): SessionArtifact {
  if (!recentFiles || recentFiles.length === 0) return base;
  const seen = new Set<string>();
  for (const img of base.images) seen.add(img.path);
  for (const f of base.files) seen.add(f.path);
  const images = [...base.images];
  const files = [...base.files];
  for (const f of recentFiles) {
    const raw = (f.path ?? "").trim();
    if (!raw) continue;
    const abs = resolveArtifactPath(raw, cwd);
    if (!abs || seen.has(abs)) continue;
    // 后端只吐 `toMediaUrl` 可直出的绝对路径；相对路径按 cwd 归一后仍收。
    if (!toMediaUrl(abs)) continue;
    seen.add(abs);
    if (isImagePathLike(abs)) images.push({ path: abs, kind: f.kind ?? "recent" });
    else files.push({ path: abs, kind: f.kind ?? "recent" });
    if (images.length + files.length >= 100) break;
  }
  return { images, files };
}

/** agent 文本兜底：markdown 链接指向的文件（含相对 `*.md`；图片跳过，已在 images 中）。 */
function extractMarkdownFileLinks(text: string): SessionFile[] {
  if (!text || !text.includes("](")) return [];
  const out: SessionFile[] = [];
  const re = /\[[^\]]*\]\(\s*<?([^)\s]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = (m[1] ?? "").trim();
    if (!raw || raw.startsWith("#")) continue;
    if (raw.startsWith("http://") || raw.startsWith("https://")) continue;
    if (raw.startsWith("data:") || raw.startsWith("blob:")) continue;
    if (/\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i.test(raw)) continue;
    if (isAbsolutePathLike(raw)) {
      out.push({ path: raw, kind: "link" });
    } else if (/^[^:*?"<>|\s]+\.[a-z0-9]{1,10}$/i.test(raw) && !raw.includes("://")) {
      out.push({ path: raw, kind: "link" });
    }
    if (out.length >= 20) break;
  }
  return out;
}

export function collectSessionArtifacts(msgs: ChatMsg[], cwd?: string): SessionArtifact {
  const seen = new Set<string>();
  const images: SessionFile[] = [];
  const files: SessionFile[] = [];
  const pushFile = (rawPath: string, kind?: string, status?: string | null) => {
    const abs = resolveArtifactPath(rawPath, cwd);
    if (!abs || seen.has(abs)) return;
    seen.add(abs);
    files.push({ path: abs, kind, status });
  };
  const pushImage = (rawSrc: string, alt?: string) => {
    const abs = resolveArtifactPath(rawSrc, cwd);
    if (!abs || seen.has(abs)) return;
    seen.add(abs);
    images.push({ path: abs, kind: "image" });
    void alt;
  };
  for (const m of msgs) {
    if (m.images) {
      for (const img of m.images) {
        const src = (img.src ?? "").trim();
        if (!src) continue;
        pushImage(src, img.alt);
      }
    }
    if (m.files) {
      for (const f of m.files) {
        const p = (f.path ?? "").trim();
        if (!p) continue;
        pushFile(p, f.kind, f.status);
      }
    }
    if (m.role === "agent" && m.text) {
      for (const f of extractMarkdownFileLinks(m.text)) {
        pushFile(f.path, f.kind, null);
      }
    }
    if (images.length + files.length >= 100) break;
  }
  return { images, files };
}

function CopyPathButton({ path }: { path: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  const label = state === "done" ? "已复制" : state === "error" ? "复制失败" : "复制";
  return (
    <button
      type="button"
      className="chat-artifact-item__copy"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        if (!path) {
          setState("error");
          window.setTimeout(() => setState("idle"), 1500);
          return;
        }
        void navigator.clipboard
          ?.writeText(path)
          .then(() => {
            setState("done");
            window.setTimeout(() => setState("idle"), 1500);
          })
          .catch(() => {
            setState("error");
            window.setTimeout(() => setState("idle"), 1500);
          });
      }}
    >
      {label}
    </button>
  );
}

export function SessionFilesPanel({
  msgs,
  cwd,
  recentFiles,
  excludePaths,
}: {
  msgs: ChatMsg[];
  cwd?: string;
  recentFiles?: SessionFile[];
  /** 跨轮去重：同 path 只留最新轮，本轮命中则不渲染。 */
  excludePaths?: string[];
}) {
  // 内容签名防 `items.map()` 新引用死循环（见 `04-pitfalls.md [R4D8KQ]`）：只依赖 key 拼接 + recent 路径拼接。
  const signature = useMemo(() => msgs.map((m) => m.key).join("|"), [msgs]);
  const recentSignature = useMemo(
    () => (recentFiles ?? []).map((f) => f.path).join("|"),
    [recentFiles],
  );
  const excludeSignature = useMemo(() => (excludePaths ?? []).join("|"), [excludePaths]);
  const artifacts = useMemo(() => {
    const merged = mergeRecentArtifacts(collectSessionArtifacts(msgs, cwd), recentFiles, cwd);
    if (!excludePaths || excludePaths.length === 0) return merged;
    const excluded = new Set(excludePaths);
    return {
      images: merged.images.filter((f) => !excluded.has(f.path)),
      files: merged.files.filter((f) => !excluded.has(f.path)),
    };
  }, [msgs, signature, cwd, recentFiles, recentSignature, excludePaths, excludeSignature]);
  const all = [...artifacts.images, ...artifacts.files];
  const [expanded, setExpanded] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // 切轮（签名变）回落到收起态，避免跨轮残留展开。
  useEffect(() => {
    setExpanded(false);
  }, [signature, recentSignature, excludeSignature]);
  const visible = expanded ? all : all.slice(0, 4);
  const hiddenCount = all.length - visible.length;
  // 图片子集（保持 `all` 顺序），供查看器翻页；非图片走原逻辑。
  const viewerItems: ViewerImageItem[] = all
    .filter((f) => isImagePathLike(f.path))
    .map((f) => {
      const src = toMediaUrl(f.path);
      if (!src) return null;
      return { src, rawPath: f.path, name: basenameOf(f.path) } as ViewerImageItem;
    })
    .filter((v): v is ViewerImageItem => v !== null);
  if (all.length === 0) return null;
  const openPreview = (absPath: string) => {
    const raw = (absPath ?? "").trim();
    if (!raw) return;
    // 图片（含浏览器可查看的远端/data）：统一进全屏查看器；Tauri 下用查看器内定位按钮。
    if (isImagePathLike(raw)) {
      const href = toMediaUrl(raw);
      if (href) {
        const idx = viewerItems.findIndex((v) => v.rawPath === raw || v.src === href);
        setViewerIndex(idx >= 0 ? idx : 0);
        return;
      }
    }
    // 桌面壳：单击直接开文件夹并定位文件，失败回退原链。
    if (isDesktopShell() && isAbsolutePathLike(raw)) {
      void revealInDesktopShell(raw).then((ok) => {
        if (ok) return;
        const href = toMediaUrl(raw);
        if (href) window.open(href, "_blank", "noreferrer");
      });
      return;
    }
    const href = toMediaUrl(raw);
    if (!href) return;
    window.open(href, "_blank", "noreferrer");
  };
  return (
    <div className="chat-artifacts" aria-label={`任务产出 ${all.length} 个`}>
      <div className="chat-artifacts__title">任务产出</div>
      <div className="chat-artifacts__list">
        {visible.map((f, i) => {
          const name = basenameOf(f.path);
          const ext = name.split(".").pop()?.toLowerCase() ?? "";
          void ext;
          return (
            <div
              key={`${f.path}#${i}`}
              className="chat-artifact-item"
              role="button"
              tabIndex={0}
              title={f.path}
              onClick={() => openPreview(f.path)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openPreview(f.path);
                }
              }}
            >
              <span
                className="chat-artifact-item__icon"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: getFileIconSvg(name) }}
              />
              <span className="chat-artifact-item__name">{name}</span>
              <CopyPathButton path={f.path} />
            </div>
          );
        })}
      </div>
      {all.length > 4 && (
        <button
          type="button"
          className="chat-artifacts__more"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "收起" : `展开其余 ${hiddenCount} 个`}
        </button>
      )}
      {viewerIndex !== null && viewerItems[viewerIndex] && (
        <ImageViewer
          items={viewerItems}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </div>
  );
}
