// Warrenq 登录批量封装：用户名/密码 → oauth 登录 → 租户信息 → token 包。
// 全经 server 单一入口转发（`auth` 族 → `{base}/oauth/v2/oauth/*`，
// `platform` 族 → `{base}/platform/v2/*`）；server 只做转发，两步组装在前端。
// 口径对标源 `extensions/gildata/src/warrenq-login.ts` + `ui/.../warrenq-login.ts`。

import { requestJson, type RequestOptions } from "../../shared/lib/io";
import type { TenantSelfEnvelope, WarrenqLoginEnvelope, WarrenqToken } from "./types";

const AUTH = "/api/upstream/auth";
const PLATFORM = "/api/upstream/platform";

/** 源端静态请求头（`warrenq-login.ts` 原样沿用，勿改）。 */
const STATIC_LOGIN_HEADERS: Record<string, string> = {
  appcode: "d2583cad7c7062390192723be55a2f1b",
  Authorization: "c2EtY2xpZW50LXdlYjpxV2VyQDEyMzQ=",
  white: "1776348917550",
  "white-signature": "6c3beb20b327a50836af46b1f8dc96b0",
};

/** 密码编码：XOR（key=0x12）后 `CV16` 前缀（源 `warrenq-login.ts:encodeSecret` 原样移植）。 */
export function encodeSecret(password: string): string {
  const keyVal = parseInt("0x12", 16);
  const arr: number[] = [password.length ^ keyVal];
  for (let j = 0; j < password.length; j++) {
    arr.push(password.charCodeAt(j) ^ keyVal);
  }
  arr.push(keyVal);
  return `CV16${arr.join("%")}`;
}

/** 登录单步超时（oauth + 租户两连调，测试环境慢，默认 30s，可被调用方覆盖）。 */
const LOGIN_TIMEOUT_MS = 30_000;

/** 第一步：登录取 access_token（POST multipart，上游 `{base}/oauth/v2/oauth/login`）。 */
async function loginAndGetAccessToken(
  username: string,
  password: string,
  opts: RequestOptions = {},
): Promise<string> {
  const callOpts: RequestOptions = { timeoutMs: LOGIN_TIMEOUT_MS, ...opts, token: null };
  const form = new FormData();
  form.append("username", username.trim());
  form.append("password", password);
  const body = await requestJson<WarrenqLoginEnvelope>(
    "POST",
    `${AUTH}/login`,
    form,
    { ...callOpts, headers: STATIC_LOGIN_HEADERS },
  );
  if (!body?.success) throw new Error(body?.message || "登录失败");
  const token =
    body.data?.access_token ?? body.data?.accessToken ?? body.data?.token ?? "";
  if (!token) throw new Error("登录失败，无法获取 access_token");
  return token;
}

/** 第二步：租户信息（POST `{base}/platform/v2/sysUser/self`，Bearer 透传，空 JSON 体）。 */
async function fetchTenantInfo(accessToken: string, opts: RequestOptions = {}): Promise<WarrenqToken> {
  const callOpts: RequestOptions = { timeoutMs: LOGIN_TIMEOUT_MS, ...opts, token: null };
  const body = await requestJson<TenantSelfEnvelope>("POST", `${PLATFORM}/sysUser/self`, {}, {
    ...callOpts,
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const inner = body?.data;
  const userId = inner?.userId !== undefined && inner?.userId !== null ? String(inner.userId) : "";
  const tenantId =
    inner?.tenantId !== undefined && inner?.tenantId !== null ? String(inner.tenantId) : "";
  if (!userId || !tenantId) throw new Error("无法从响应中解析租户信息");
  const tenants = inner?.userTenants ?? [];
  const preferred = tenants.find((t) => t.defaultFlag === 1) ?? tenants[0];
  return {
    token: accessToken,
    userId,
    userName: inner?.userName ?? "",
    tenantId,
    tenantCode: preferred?.tenantCode ?? "",
  };
}

/** 用户名/密码登录（密码先 `encodeSecret`），返回 token 包（不落盘）。 */
export async function warrenqLogin(
  username: string,
  password: string,
  opts: RequestOptions = {},
): Promise<WarrenqToken> {
  if (!username.trim()) throw new Error("用户名不能为空");
  if (!password) throw new Error("密码不能为空");
  const accessToken = await loginAndGetAccessToken(username.trim(), encodeSecret(password), opts);
  return fetchTenantInfo(accessToken, opts);
}
