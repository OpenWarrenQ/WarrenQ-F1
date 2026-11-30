// Gildata 模型会话 REST：登录结果落 server 内存 + 会话级 profile（sessionStorage，会话内 F5 保留，关页即丢）。
// 全经同源 `/api/*`，server 只做原子写/就绪态/删除，不记 token 明文日志。
// 口径对标源 `extensions/gildata/src/warrenq-login.ts` + `scripts/gildata-token.py` 同文件。

import { ApiError, getExplicitToken, requestJson, setExplicitToken } from "../../shared/lib/io";
import type { WarrenqToken } from "../auth/types";
import { fetchSkillCategories } from "../skillMarket/api";
import type { GildataModelStatus, SaveGildataSessionResult } from "./types";

const SESSION = "/api/gildata/session";
const MODEL_STATUS = "/api/gildata/model-status";

/** login 登录成功后，把同一 token 包存 server 内存（best-effort：失败不抛，由调用方降级）。 */
export async function saveGildataSession(token: WarrenqToken): Promise<SaveGildataSessionResult> {
  return requestJson<SaveGildataSessionResult>("POST", SESSION, {
    token: token.token,
    userId: token.userId,
    userName: token.userName ?? "",
    tenantId: token.tenantId,
    tenantCode: token.tenantCode ?? "",
  });
}

/** 同步登录结果到 server，不阻塞登录主流程（失败 warn，启动补同步会再试）。 */
export function syncGildataSession(token: WarrenqToken): void {
  void saveGildataSession(token).catch((e: unknown) => {
    console.warn("[gildata] sync server memory failed after login", e);
  });
}

/** 清会话登录 profile（401 过期/登出/补同步失败时与 token 同清，同时清 localStorage 残留防复活）。 */
export function clearStoredLoginProfile(): void {
  try {
    window.sessionStorage.removeItem(LOGIN_PROFILE_KEY);
    window.sessionStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
    window.localStorage.removeItem(LOGIN_PROFILE_KEY);
    window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
  } catch {
    // ignore
  }
}

/** 就绪态：base 已配 + 内存会话存在，UI 据此显示默认模型（不含 token 明文）。 */
export async function getGildataModelStatus(): Promise<GildataModelStatus> {
  return requestJson<GildataModelStatus>("GET", MODEL_STATUS, undefined, { token: null });
}

/** 登出时清 server 内存会话，浏览器侧同时 `setExplicitToken(null)`。 */
export async function clearGildataSession(): Promise<void> {
  await requestJson("DELETE", SESSION, undefined, { token: null }).catch(() => undefined);
}

/** 登录 profile 键（与 `pages/login/LoginPage.tsx:LOGIN_PROFILE_KEY` 同值，启动补同步用）。 */
const LOGIN_PROFILE_KEY = "xiaoq.web.loginProfile";
/** 旧品牌兼容（一次性迁移）。 */
const LEGACY_LOGIN_PROFILE_KEY = "codex.web.loginProfile";

interface StoredLoginProfile {
  userId: string;
  userName: string;
  tenantId: string;
  tenantCode: string;
}

function readStoredLoginProfile(): StoredLoginProfile | null {
  try {
    const raw =
      window.sessionStorage.getItem(LOGIN_PROFILE_KEY) ??
      window.sessionStorage.getItem(LEGACY_LOGIN_PROFILE_KEY);
    // 老版本 localStorage 长效 profile 只清理不用：新开应用必走登录，不复活免登。
    try {
      window.localStorage.removeItem(LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
    } catch {
      // ignore
    }
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredLoginProfile>;
    if (typeof v.userId !== "string" || typeof v.tenantId !== "string") return null;
    if (!v.userId || !v.tenantId) return null;
    return {
      userId: v.userId,
      userName: typeof v.userName === "string" ? v.userName : "",
      tenantId: v.tenantId,
      tenantCode: typeof v.tenantCode === "string" ? v.tenantCode : "",
    };
  } catch {
    return null;
  }
}

/**
 * 启动补同步（会话级：同标签页 F5 后用 sessionStorage token 恢复 server 内存；新开无 token 直接 false）：
 * 有 token 时先用技能广场 `GET /skill/categories` 验活，
 * 可用则 `POST /api/gildata/session` 补写 server 内存（server 重启即丢，需补），
 * 401/403 则清 token+profile 并回 false（调用方跳登录页）。
 * 超时/断网等 fail-open 回 true（不拦，离线时后续 401 再劫持）。
 * profile 缺失/补写失败回 false 并 warn（不再静默绿，前端绿 JY 红的根因）。
 */
export async function ensureGildataSessionSynced(): Promise<boolean> {
  const token = getExplicitToken();
  if (!token) return false;
  try {
    await fetchSkillCategories();
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      try {
        setExplicitToken(null);
      } catch {
        // ignore
      }
      clearStoredLoginProfile();
      return false;
    }
    return true;
  }
  try {
    const profile = readStoredLoginProfile();
    if (!profile) {
      console.warn("[gildata] login profile missing, server memory cannot be restored; please re-login");
      return false;
    }
    await saveGildataSession({
      token,
      userId: profile.userId,
      userName: profile.userName,
      tenantId: profile.tenantId,
      tenantCode: profile.tenantCode,
    });
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      try {
        setExplicitToken(null);
      } catch {
        // ignore
      }
      clearStoredLoginProfile();
      return false;
    }
    console.warn("[gildata] sync server memory failed, JY tools may report no auth token", e);
    return false;
  }
  return true;
}
