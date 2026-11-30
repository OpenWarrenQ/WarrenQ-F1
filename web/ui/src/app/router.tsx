// 路由表（唯一定义）：`HashRouter` 下的全部 `Routes`。
// - `/home` 挂 `HomeLayout`（壳，见 pages/home/HomeLayout.tsx），子页见 pages/home/sub/*；
// - `/personal` 为无壳独立路由，默认子 tab 取 `DEFAULT_PERSONAL_TAB_ID`（account-info，
//   见 `./routing`），`index` 与 `*` 兜底都归一到这里；`/login` 为无壳独立路由（常驻，替代旧 `/test-login`）；
// - `/test-login` 仅兼容重定向到 `/login`；
// - `/`、`*` 归一到 `/home`（无旧顶级兼容）。
import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import { HomeLayout } from "../pages/home/HomeLayout";
import { HomeLanding } from "../pages/home/HomeLanding";
import { HomeChatSubPage } from "../pages/home/sub/HomeChatSubPage";
import { HomeSkillsSubPage } from "../pages/home/sub/HomeSkillsSubPage";
import { HomeExpertSubPage } from "../pages/home/sub/HomeExpertSubPage";
import { HomeCronSubPage } from "../pages/home/sub/HomeCronSubPage";
import { HomeMcpSubPage } from "../pages/home/sub/HomeMcpSubPage";
import { HomeSettingsSubPage } from "../pages/home/sub/HomeSettingsSubPage";
import { PersonalLayout } from "../pages/personal/PersonalLayout";
import { PersonalAccountSubPage } from "../pages/personal/sub/PersonalAccountSubPage";
import { PersonalUsageSubPage } from "../pages/personal/sub/PersonalUsageSubPage";
import { PersonalModelSubPage } from "../pages/personal/sub/PersonalModelSubPage";
import { PersonalMcpSubPage } from "../pages/personal/sub/PersonalMcpSubPage";
import { PersonalIntegrationSubPage } from "../pages/personal/sub/PersonalIntegrationSubPage";
import { PersonalHelpSubPage } from "../pages/personal/sub/PersonalHelpSubPage";
import { RequireAuth } from "../features/auth/RequireAuth";
import { closeLogin, DEFAULT_PERSONAL_TAB_ID } from "./routing";

// 新版登录页（聚源个人中心移植版，默认登录入口）
const GildataLoginPage = lazy(() =>
  import("../pages/gildata-login/GildataLoginPage").then((m) => ({ default: m.GildataLoginPage })),
);
// 旧版登录页（代码保留，路由移至 /login-legacy）
const LoginPage = lazy(() =>
  import("../pages/login/LoginPage").then((m) => ({ default: m.LoginPage })),
);

function PersonalStandalone() {
  return (
    <main className="personal-standalone">
      <PersonalLayout />
    </main>
  );
}

function LoginStandalone() {
  return (
    <Suspense fallback={<div className="panel empty">加载中…</div>}>
      <GildataLoginPage />
    </Suspense>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/home"
        element={
          <RequireAuth>
            <HomeLayout />
          </RequireAuth>
        }
      >
        <Route index element={<HomeLanding />} />
        <Route path="chat" element={<HomeChatSubPage />} />
        <Route path="skills" element={<HomeSkillsSubPage />} />
        <Route path="expert" element={<HomeExpertSubPage />} />
        <Route path="mcp" element={<HomeMcpSubPage />} />
        <Route path="cron" element={<HomeCronSubPage />} />
        <Route path="settings" element={<HomeSettingsSubPage />} />
      </Route>
      <Route
        path="/personal"
        element={
          <RequireAuth>
            <PersonalStandalone />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to={DEFAULT_PERSONAL_TAB_ID} replace />} />
        <Route path="account-info" element={<PersonalAccountSubPage />} />
        <Route path="usage-management" element={<PersonalUsageSubPage />} />
        <Route path="model-configuration" element={<PersonalModelSubPage />} />
        <Route path="mcp-service-config" element={<PersonalMcpSubPage />} />
        <Route path="integration-assistant" element={<PersonalIntegrationSubPage />} />
        <Route path="help-feedback" element={<PersonalHelpSubPage />} />
        <Route path="*" element={<Navigate to={DEFAULT_PERSONAL_TAB_ID} replace />} />
      </Route>
      <Route path="/login" element={<LoginStandalone />} />
      <Route
        path="/login-legacy"
        element={
          <Suspense fallback={<div className="panel empty">加载中…</div>}>
            <LoginPage onClose={closeLogin} />
          </Suspense>
        }
      />
      <Route path="/test-login" element={<Navigate to="/login" replace />} />
      <Route path="/" element={<Navigate to="/home" replace />} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  );
}
