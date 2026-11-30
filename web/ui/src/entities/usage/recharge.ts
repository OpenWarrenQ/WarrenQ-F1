// 充值跳转复用（从 `pages/personal/sub/PersonalUsageSubPage.tsx` 原样抽出，供用量管理与聚粒不足提示共用）。
// 口径：`GET /api/config` 下发 `gildataFrontBase`，含 `test` 走测试域名，否则生产；
// 无 token 置灰；桌面壳（Tauri）走 `plugin:opener|open_url` 调系统浏览器，浏览器走 `window.open`。
import { useCallback, useEffect, useState } from "react";
import { getExplicitToken, requestJson, subscribeExplicitToken } from "../../shared/lib/io";
import { desktopInvoke, isDesktopShell } from "../../shared/lib/tauriBridge";

export const RECHARGE_TEST_BASE = "http://test.webhome.in.gildata.com/allInDataTest/gildata-personal-center";
export const RECHARGE_PROD_BASE = "https://ufe.gildata.com/allInDataTest/gildata-personal-center";

/** 拼充值链接：frontBase 为 null（老 server 未重启）时按测试域名兜底。 */
export function buildRechargeUrl(frontBase: string | null, token: string): string {
  const base = !frontBase || frontBase.includes("test") ? RECHARGE_TEST_BASE : RECHARGE_PROD_BASE;
  return `${base}/#/personal-center/recharge?token=${encodeURIComponent(token)}&tab=f1`;
}

/** 打开充值链接：桌面壳调系统浏览器，失败回退 `window.open`。 */
export function openRechargeUrl(url: string): void {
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

/** 充值能力 Hook：订阅显式 token + 拉 `/api/config` 拿 frontBase，开箱即用。 */
export function useRecharge(): {
  token: string | null;
  frontBase: string | null;
  canRecharge: boolean;
  openRecharge: () => void;
} {
  const [frontBase, setFrontBase] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(() => getExplicitToken());

  useEffect(() => subscribeExplicitToken(setToken), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cfg = await requestJson<{ gildataFrontBase?: string | null }>("GET", "/api/config");
        if (!cancelled && typeof cfg.gildataFrontBase === "string") setFrontBase(cfg.gildataFrontBase);
      } catch {
        // 忽略：回退按生产域名拼充值链接。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openRecharge = useCallback(() => {
    if (!token) return;
    openRechargeUrl(buildRechargeUrl(frontBase, token));
  }, [frontBase, token]);

  return { token, frontBase, canRecharge: !!token, openRecharge };
}
