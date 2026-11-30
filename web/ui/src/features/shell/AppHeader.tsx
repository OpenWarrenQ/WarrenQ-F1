// 公共 Web 头部（顶部 44px 工具条）：浏览器与桌面外壳共用同一份 DOM。
//
// - 右侧用户 icon：hover 出下拉菜单（个人中心 / 退出登录）。
//   「个人中心」→ `navigatePersonal()` 进 `#/personal/account-info`（个人中心唯一入口，默认账号信息页）；
//   「退出登录」→ 调服务端登出接口（失败不阻塞）→ 清本地 token/profile → 跳 `#/login` + 整页重载。
//   **浏览器与桌面外壳（Tauri）一致**：只清登录态回登录页，绝不关闭窗口/退出进程——
//   用户点“退出登录”是换账号，不是退出程序；真退程序走窗口右上 ✕（`WindowControls`）。
//   退出逻辑对标源 `gildata-personal-center/.../PersonalCenterHeader.vue#handleLogout`。
// - 已在个人中心时按钮置为当前页态（`aria-current="page"` 高亮）。
// - 桌面（Tauri）模式下同一份 DOM 兼作自定义标题栏：外壳注入 `__TAURI_INTERNALS__` 时
//   给 `<header>`/空白区打 `data-tauri-drag-region` 作为拖拽区，并渲染窗口控制按钮。
//   当前仓库未引入 Tauri，`isDesktopShell()` 恒 false → 浏览器模式：无拖拽区、无窗口按钮。
// - 装配位置见 `app/App.tsx`：home / personal 路由共用本组件；登录页不用本组件，
//   Tauri 下用 `WindowControls` 极简标题栏（见 `App.tsx#AppShell`），浏览器下无头部。
import "./app-header.css";
import { isDesktopShell, runWindowAction, WindowControls } from "./WindowControls";

export { isDesktopShell, runWindowAction };
import { useState } from "react";
import { useLocation } from "react-router";
import { navigatePersonal } from "../../app/routing";
import { oauthLogout } from "../../entities/auth/personalApi";
import { logoutAndGoLogin } from "../auth/logout";

/**
 * 退出登录（对标源 `PersonalCenterHeader.vue#handleLogout`）：
 * 1. 先调接口失效服务端会话（此时令牌还在，由 io 层自动带上）；
 * 2. 清 server 侧 gildata 会话 + 本地 token / 用户资料；
 * 3. 跳登录页 `#/login` 并整页重载（浏览器与桌面外壳同一路径，不关窗、不退进程）；
 *    重载是为了清掉 zustand 内存态，换账号后不残留上个账号的工作台/对话数据。
 * 接口失败不阻塞本地登出——否则用户会卡在登不出去的状态。
 */
async function handleLogout(): Promise<void> {
  try {
    await oauthLogout();
  } catch (error) {
    // 失败原因需要留痕便于排查，但不影响登出流程
    console.warn("[logout] 服务端登出失败，仅清理本地登录态", error);
  }
  await logoutAndGoLogin();
}

/** 用户入口图标（feather `user`，24 系描边 currentColor）。 */
function UserIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

export function AppHeader() {
  const desktop = isDesktopShell();
  const location = useLocation();
  const onPersonal = location.pathname.replace(/\/+$/, "").startsWith("/personal");
  const [menuOpen, setMenuOpen] = useState(false);
  // 拖拽区只在桌面外壳里生效；浏览器模式下不打该属性，避免无意义标记。
  // Tauri 的拖拽判定是「mousedown 的目标元素带该属性」，所以按钮/icon 作为子元素仍可正常点击，
  // 空白区（spacer/头部本身）才是拖拽区。
  const drag = desktop ? { "data-tauri-drag-region": "" } : {};

  return (
    <header className="app-header" aria-label="顶部工具栏" {...drag}>
      <span className="app-header__spacer" {...drag} />
      {/*
        用户入口 + hover 下拉（个人中心 / 退出登录）。
        菜单与触发器同属一个 wrapper：hover 判定在 wrapper 上，鼠标从按钮
        移到菜单途中不会离开 hover 区域（菜单用 pt-1 造间距补住缝隙）。
      */}
      <div
        className={`app-header__user-wrap${menuOpen ? " is-open" : ""}`}
        onMouseEnter={() => setMenuOpen(true)}
        onMouseLeave={() => setMenuOpen(false)}
      >
        <button
          type="button"
          className={`app-header__user${onPersonal ? " is-active" : ""}`}
          aria-label="个人中心"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => {
            setMenuOpen(false);
            navigatePersonal();
          }}
        >
          <UserIcon />
        </button>
        <div className="app-header__user-menu" role="menu" aria-label="个人中心菜单">
          <div className="app-header__user-menu-card">
            <button
              type="button"
              role="menuitem"
              className="app-header__user-menu-item"
              onClick={() => {
                setMenuOpen(false);
                navigatePersonal();
              }}
            >
              <UserIcon size={14} />
              <span>个人中心</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="app-header__user-menu-item app-header__user-menu-item--danger"
              onClick={() => {
                setMenuOpen(false);
                void handleLogout();
              }}
            >
              <svg
                width={14}
                height={14}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              <span>退出登录</span>
            </button>
          </div>
        </div>
      </div>
      <WindowControls />
    </header>
  );
}
