// 路由跳转薄 wrapper（react-router HashRouter 为真源）。
//
// 规则（agents/06-frontend-migration.md §3）：静态托管零后端改动，默认 hash。
// 所有主区切换（侧栏菜单、新建/打开对话、登录入口）都走本模块；
// 内部直接写 `window.location.hash`，HashRouter 监听 hashchange 自动导航，
// 因此非组件上下文（store/cron 回调等）也能跳，无需 useNavigate。
import type { RightView } from "../api/types";
import { useWebStore } from "./store";
import { getExplicitToken } from "../shared/lib/io";

function go(hash: string): void {
  if (window.location.hash !== hash) window.location.hash = hash;
}

/**
 * 个人中心默认子 tab（`pages/personal/tabs.ts` 的 `account-info`）。
 * 唯一定义在此：`router.tsx` 的 `index`/`*` 兜底与 `navigatePersonal()` 共用，
 * 避免「默认页」散落两处互相漂移。
 */
export const DEFAULT_PERSONAL_TAB_ID = "account-info";

/** 切换 home 壳内子页。login 独立路由，不走这里。 */
export function navigate(view: RightView, search?: URLSearchParams): void {
  const store = useWebStore.getState();
  store.setTestLoginOpen(false);
  store.setView(view);
  const path = view === "home" ? "#/home" : `#/home/${view}`;
  go(search?.size ? `${path}?${search}` : path);
}

/**
 * 独立路由：个人中心（无 home 壳）。
 * 不带 tab 默认落「账号信息」页 `#/personal/account-info`（顶部用户 icon 的唯一入口，
 * 直接给出完整 hash 不带重定向闪烁；`router.tsx` 的 `index`/`*` 兜底同为此页）。
 */
export function navigatePersonal(tabId?: string): void {
  useWebStore.getState().setTestLoginOpen(false);
  if (tabId) go(`#/personal/${tabId}`);
  else go(`#/personal/${DEFAULT_PERSONAL_TAB_ID}`);
}

/** personal 子 tab 直连（可分享/刷新保持）：`#/personal/<tabId>`。 */
export function navigatePersonalTab(tabId: string): void {
  navigatePersonal(tabId);
}

/** 独立路由：返回工作台。 */
export function navigateHome(): void {
  navigate("home");
}

/**
 * 首页空态模板卡 → 定时任务页并预填表单（对标源 `home-task-page:handleCronTemplateSelect`）。
 * 源语义：`/home/cron?value=&title=` 由 `cron-page:initUseTaskTemp` 消费后自动打开表单；
 * 本仓库 hash 路由：写 `#/home/cron?template=`，由 `CronPage` 消费后 `openCreate(card.draft())`。
 */
export function navigateCronWithTemplate(templateValue: string): void {
  const v = (templateValue ?? "").trim();
  if (!v) {
    navigate("cron");
    return;
  }
  navigate("cron", new URLSearchParams({ template: v }));
}

/** 首页运行结果 → 定时任务页并打开指定任务的详情。 */
export function navigateCronJob(jobId: string): void {
  navigate("cron", new URLSearchParams({ jobId }));
}

/** 打开正式登录页（独立路由 `#/login`）；旧 `openTestLogin` 为兼容别名。 */
export function openLogin(): void {
  useWebStore.getState().setTestLoginOpen(true);
  go("#/login");
}

/** @deprecated 用 `openLogin`（`#/login`）；保留兼容旧调用方。 */
export function openTestLogin(): void {
  openLogin();
}

/** 登录页关闭/取消：统一回工作台。 */
export function closeLogin(): void {
  navigate("settings");
}

/** @deprecated 用 `closeLogin`；保留兼容旧调用方。 */
export function closeTestLogin(): void {
  closeLogin();
}

/**
 * 登录守卫（非组件上下文用）：有显式 token 返回 true；
 * 否则跳 `#/login`（不记来源页，登录后统一回 `#/home`），返回 false。
 */
export function requireLogin(): boolean {
  try {
    if (getExplicitToken()) return true;
  } catch {
    // ignore
  }
  go("#/login");
  return false;
}
