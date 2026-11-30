// 登录守卫：未登录或登录失效时劫持到 #/login。
// - 有显式 token（login 签发，sessionStorage 会话级，F5 保留/新开即丢）→ 放行；
// - 否则直接跳 #/login，**不记录来源页**（登录成功一律回 #/home，见 `goAfterLogin`）。
// - 401 全局劫持由 App 注册 setUnauthorizedHandler（io.ts 回调），此处只做首屏守卫。

import { useEffect, useLayoutEffect, useState } from "react";
import { ApiError, getExplicitToken, subscribeExplicitToken } from "../../shared/lib/io";
import { setMainWindowMode } from "../../shared/lib/tauriBridge";
import { fetchSkillCategories } from "../../entities/skillMarket/api";

/** 登录成功后的唯一落地页：工作台首页（`#/home` 新建任务页）。 */
export const LOGIN_LANDING_HASH = "#/home";

/** 已废弃的「登录前来源页」键：只用于清理旧版本残留，避免历史 sessionStorage 造成误跳。 */
const LEGACY_LOGIN_REDIRECT_KEY = "xiaoq.web.loginRedirect";
/** 旧品牌残留（一次性清理）。 */
const LEGACY_CODEX_LOGIN_REDIRECT_KEY = "codex.web.loginRedirect";

/**
 * 登录成功（或点「进入工作台」）后的统一落地：
 * 清历史回跳键 → 落 `#/home`；已在该地址则 reload 刷新登录态。
 * 无论登录前停在 `#/home/chat`、`#/personal/*` 还是别的页，一律回工作台首页。
 */
export function goAfterLogin(): void {
  try {
    window.sessionStorage.removeItem(LEGACY_LOGIN_REDIRECT_KEY);
    window.sessionStorage.removeItem(LEGACY_CODEX_LOGIN_REDIRECT_KEY);
  } catch {
    // ignore
  }
  if (window.location.hash !== LOGIN_LANDING_HASH) window.location.hash = LOGIN_LANDING_HASH;
  else window.location.reload();
}

function goLogin(): void {
  if (window.location.hash !== "#/login") window.location.hash = "#/login";
}

/** 当前是否满足免检条件（有 token 直接放行）。首屏守卫与 routing.requireLogin 共用。 */
export function hasLoginCredential(): boolean {
  if (getExplicitToken()) return true;
  return false;
}

/**
 * 初始探活（一次性，按 token 去重）：
 * 有显式 token 时调一次技能广场 `GET /skill/categories` 校验是否过期。
 * - 无 token 直接 false（不发请求）；
 * - 401/403 => false（过期）；
 * - 超时/断网/业务失败等其他错误 => true（fail-open，离线不踢登录页，后续 401 再劫持）。
 * 同一 token 同次页面生命周期只探一次；换 token 自动重探。
 */
let probedToken: string | null | undefined = undefined;
let probedPromise: Promise<boolean> | null = null;

export function probeLoginValidityOnce(): Promise<boolean> {
  const cur = getExplicitToken();
  if (!cur) return Promise.resolve(false);
  if (probedPromise && probedToken === cur) return probedPromise;
  probedToken = cur;
  probedPromise = (async () => {
    try {
      await fetchSkillCategories();
      return true;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return false;
      return true;
    }
  })();
  return probedPromise;
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<"checking" | "authed" | "blocked">("checking");

  useEffect(() => {
    let alive = true;
    const block = () => {
      setState("blocked");
      goLogin();
    };
    const check = () => {
      // 无凭证直接拦；有 token 则异步探活一次验过期。
      if (!hasLoginCredential()) {
        block();
        return;
      }
      if (!getExplicitToken()) {
        block();
        return;
      }
      // 有 token：先放 checking，探活失败再拦（过期 token 进页即跳登录）。
      void probeLoginValidityOnce().then((ok) => {
        if (!alive) return;
        if (ok) setState("authed");
        else block();
      });
    };
    check();
    const off = subscribeExplicitToken((token) => {
      if (!alive) return;
      if (token) {
        // 新 token（刚登录/重登）必须重探活确认有效，不能直接放行（否则过期残留会闪进页）。
        setState("checking");
        void probeLoginValidityOnce().then((ok) => {
          if (!alive) return;
          if (ok) setState("authed");
          else block();
        });
      } else if (!hasLoginCredential()) {
        block();
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  useLayoutEffect(() => {
    if (state === "authed") setMainWindowMode("workspace");
  }, [state]);

  if (state === "checking") {
    return <div className="panel empty">正在确认登录态…</div>;
  }
  if (state === "blocked") return null;
  return <>{children}</>;
}
