// personal 壳：标题 + 侧栏 + Outlet（子路由真源，可直连定位）。
// 对标源 personal-center/index.ts 容器语义，展示层 React 重写（不拷 Lit）。
import { NavLink, Outlet } from "react-router";
import { navigateHome } from "../../app/routing";
import { PERSONAL_TABS } from "./tabs";
import "./personal.css";

export function PersonalLayout() {
  return (
    <div className="personal-center">
      <div className="personal-center__header">
        <div>
          <h1 className="personal-center__title">个人中心</h1>
          <p className="personal-center__subtitle">管理您的账号信息和配置您的终端使用偏好</p>
        </div>
        <span className="personal-center__spacer" />
        <button type="button" className="channel-card__configure-btn" onClick={navigateHome}>
          返回工作台
        </button>
      </div>
      <div className="personal-center__content">
        <nav className="personal-center__sidebar" aria-label="个人中心导航">
          {PERSONAL_TABS.map((t) => (
            <NavLink
              key={t.id}
              to={`/personal/${t.id}`}
              className={({ isActive }) =>
                `personal-center__sidebar-item${isActive ? " active" : ""}`
              }
            >
              <span className="personal-center__sidebar-text">{t.name}</span>
            </NavLink>
          ))}
        </nav>
        <main className="personal-center__main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
