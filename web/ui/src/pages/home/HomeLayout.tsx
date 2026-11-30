// home 壳：Sidebar + home-main + Outlet（子页由 router 渲染）。
// 原 App.tsx 的 HomeLayout 原样搬迁：侧栏折叠/拖拽/窄屏/工作区拉取/审批弹窗。
// 顶部公共头部（AppHeader）由 `app/App.tsx` 在路由外统一装配（覆盖 home/personal，登录页隐藏）。
// 规则见 agents/06-frontend-migration.md §3：只做装配，不放业务。
import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { Sidebar, MENU_COLLAPSED_KEY } from "../../features/shell/Sidebar";
import {
  NARROW_NEW_MARKUP,
  NARROW_SIDEBAR_MARKUP,
  SIDEBAR_COLLAPSE_MARKUP,
} from "../../features/shell/homeIcons";
import { ApprovalModal } from "../../features/approval/ApprovalModal";
import { CronWriteApprovalModal } from "../../features/approval/CronWriteApprovalModal";
import { listWorkspaces } from "../../api/workspaces";
import { getWsClient } from "../../api/ws-client";
import { field, XIAOQ_WS_URL } from "../../api/types";
import type { RightView } from "../../api/types";
import { legacyToPresetId } from "../../api/xiaoq";
import {
  buildAutoApproveResult,
  isAutoApprovableMethod,
  isHighRiskApproval,
} from "../../features/approval/autoApproval";
import { navigate } from "../../app/routing";
import { useWebStore } from "../../app/store";

const SIDEBAR_WIDTH_KEY = "xiaoq.home.sidebar-width.v1";
const SIDEBAR_COLLAPSED_KEY = "xiaoq.home.sidebar-collapsed.v1";
const SIDEBAR_WIDTH_MIN = 180;
const SIDEBAR_WIDTH_MAX = 480;
const SIDEBAR_WIDTH_DEFAULT = 240;

function clampWidth(v: number): number {
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(v)));
}

function readWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (raw == null) return SIDEBAR_WIDTH_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? clampWidth(n) : SIDEBAR_WIDTH_DEFAULT;
  } catch {
    return SIDEBAR_WIDTH_DEFAULT;
  }
}

function readCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(key: string, v: boolean) {
  try {
    if (v) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** router pathname → home 壳内子页；未知回 home（Routes 侧同时 Navigate 归一）。 */
function subViewFromPathname(pathname: string): RightView {
  const name = pathname.replace(/\/+$/, "");
  if (name === "/home" || name === "") return "home";
  const sub = name.startsWith("/home/") ? name.slice("/home/".length) : "";
  switch (sub) {
    case "chat":
    case "skills":
    case "expert":
    case "cron":
    case "mcp":
    case "settings":
      return sub;
    default:
      return "home";
  }
}

/** home 壳：Sidebar + home-main + Outlet（子页由 router 渲染）。 */
export function HomeLayout() {
  const { setWorkspaces, setCurrentWorkspaceId, currentWorkspaceId, pushApproval } = useWebStore();
  const setView = useWebStore((s) => s.setView);
  const location = useLocation();
  const navigateRoute = useNavigate();
  const loginNotice: unknown = location.state?.loginNotice;

  useEffect(() => {
    if (typeof loginNotice !== "string") return;
    const timer = window.setTimeout(() => {
      navigateRoute(location.pathname, { replace: true, state: null });
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [loginNotice, location.pathname, navigateRoute]);

  // router 为真源：pathname 变化时同步 store.view（侧栏高亮读 useLocation）。
  useEffect(() => {
    const sub = subViewFromPathname(location.pathname);
    if (useWebStore.getState().view !== sub) setView(sub);
  }, [location.pathname, setView]);

  const [menuCollapsed, setMenuCollapsed] = useState(() => readCollapsed(MENU_COLLAPSED_KEY));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readCollapsed(SIDEBAR_COLLAPSED_KEY));
  const [sidebarWidth, setSidebarWidth] = useState(readWidth);
  const [resizing, setResizing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 800 : false,
  );
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  useEffect(() => {
    const onResize = () => {
      const narrow = window.innerWidth < 800;
      setIsNarrow(narrow);
      if (!narrow) setDrawerOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    void listWorkspaces()
      .then((list) => {
        setWorkspaces(list);
        if (!currentWorkspaceId && list.length > 0) setCurrentWorkspaceId(list[0].id);
      })
      .catch(() => undefined);
    // 登录会话已写入 server 内存，无需额外同步。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 自动审批预设：先过高危过滤，非高危直接放行不进弹窗；其余预设原样弹窗。
  // Registered once on the shared singleton; survives reconnects.
  useEffect(() => {
    const off = getWsClient(XIAOQ_WS_URL).onServerRequest((req) => {
      const st = useWebStore.getState();
      const presetId = st.preferredPreset ?? legacyToPresetId(st.preferredSandbox, st.preferredApprovalPolicy);
      if (presetId !== "auto" || !isAutoApprovableMethod(req.method)) {
        pushApproval({ id: req.id, method: req.method, params: req.params });
        return;
      }
      // 高危匹配需要工作区根：优先触发该审批的 thread.cwd，回退当前工作区。
      const p = (req.params ?? {}) as Record<string, unknown>;
      const threadId = field<string>(p, "threadId", "thread_id");
      let root: string | null = null;
      if (threadId) root = st.threads.find((t) => t.id === threadId)?.cwd ?? null;
      if (!root && st.activeThreadId) root = st.threads.find((t) => t.id === st.activeThreadId)?.cwd ?? null;
      if (!root && st.currentWorkspaceId) root = st.workspaces.find((w) => w.id === st.currentWorkspaceId)?.cwd ?? null;
      if (isHighRiskApproval(req.method, req.params, root)) {
        pushApproval({ id: req.id, method: req.method, params: req.params });
        return;
      }
      const result = buildAutoApproveResult(req.method, req.params);
      if (result === null) {
        pushApproval({ id: req.id, method: req.method, params: req.params });
        return;
      }
      const ok = getWsClient(XIAOQ_WS_URL).respondToServer(req.id, result);
      // WS 断开时发不出去，回落弹窗避免远端一直挂起。
      if (!ok) pushApproval({ id: req.id, method: req.method, params: req.params });
      else console.debug("[auto-approval] auto-passed", req.method);
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleMenuCollapse = useCallback(() => {
    setMenuCollapsed((v) => {
      writeCollapsed(MENU_COLLAPSED_KEY, !v);
      return !v;
    });
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((v) => {
      writeCollapsed(SIDEBAR_COLLAPSED_KEY, !v);
      return !v;
    });
  }, []);

  const onResizerPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (isNarrow || sidebarCollapsed) return;
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startW: sidebarWidth };
      setResizing(true);
      const onMove = (ev: PointerEvent) => {
        const st = dragRef.current;
        if (!st) return;
        setSidebarWidth(clampWidth(st.startW + (ev.clientX - st.startX)));
      };
      const onUp = () => {
        const st = dragRef.current;
        dragRef.current = null;
        setResizing(false);
        if (st) {
          try {
            localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clampWidth(sidebarWidth)));
          } catch {
            // ignore
          }
        }
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
      };
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp);
    },
    [isNarrow, sidebarCollapsed, sidebarWidth],
  );

  const narrow = isNarrow;
  const showResizer = !narrow && !sidebarCollapsed;

  return (
    <div
      className={`home-shell${narrow ? " home-shell--narrow" : ""}${narrow && drawerOpen ? " home-shell--drawer-open" : ""}${sidebarCollapsed ? " home-shell--sidebar-collapsed" : ""}${resizing ? " home-shell--resizing" : ""}`}
      style={showResizer ? ({ "--home-sidebar-width": `${sidebarWidth}px` } as React.CSSProperties) : undefined}
    >
      {!sidebarCollapsed && (
        <Sidebar menuCollapsed={menuCollapsed} onToggleMenuCollapse={toggleMenuCollapse} />
      )}
      {showResizer && (
        <div
          className="home-sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整侧栏宽度"
          onPointerDown={onResizerPointerDown}
        >
          <button
            type="button"
            className="home-sidebar-resizer__btn"
            aria-label="收起左侧栏"
            onClick={(e) => {
              e.stopPropagation();
              toggleSidebarCollapsed();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            dangerouslySetInnerHTML={{ __html: SIDEBAR_COLLAPSE_MARKUP }}
          />
        </div>
      )}

      {narrow && drawerOpen && (
        <button
          type="button"
          className="home-drawer-backdrop"
          aria-label="关闭侧栏"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      <main className="home-main">
        {(narrow || sidebarCollapsed) && (
          <div className="home-narrow-bar" aria-label="窄屏工具栏">
            <button
              type="button"
              className="home-narrow-bar__btn"
              onClick={() =>
                sidebarCollapsed && !narrow ? toggleSidebarCollapsed() : setDrawerOpen((v) => !v)
              }
            >
              <span
                className="home-narrow-bar__icon home-narrow-bar__icon--sidebar"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: NARROW_SIDEBAR_MARKUP }}
              />
              <span className="home-narrow-bar__label">展开左侧栏</span>
            </button>
            <button
              type="button"
              className="home-narrow-bar__btn"
              onClick={() => {
                useWebStore.getState().setActiveThreadId(null);
                navigate("home");
                setDrawerOpen(false);
              }}
            >
              <span
                className="home-narrow-bar__icon home-narrow-bar__icon--new"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: NARROW_NEW_MARKUP }}
              />
              <span className="home-narrow-bar__label">新建任务</span>
            </button>
          </div>
        )}
        {typeof loginNotice === "string" && (
          <div className="home-login-notice" role="status">{loginNotice}</div>
        )}
        <Outlet />
      </main>
      <ApprovalModal />
      <CronWriteApprovalModal />
    </div>
  );
}
