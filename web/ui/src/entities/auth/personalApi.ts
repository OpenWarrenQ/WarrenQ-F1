// 聚源个人中心登录/注册 API（React 移植版）。
// 移植自源模块 `gildata-personal-center/src/api/{login,register}.ts`，
// 正式登录和登录发码经 `/api/gildata/login*` 进入终端登录网关。
// 注册、租户信息及登出仍经 `/api/upstream/*` 转发。
//
// 注册属公开接口，不携带既有令牌，改用公开客户端凭据
// （Authorization: LOGIN_CLIENT_AUTHORIZATION）；网关强制校验 white-signature，
// 由 `whiteSignatureHeaders` 动态生成（md5(`${原文}#${时间戳}`)，原文口径与源项目一致：
// 相对 baseURL 的路径或 JSON body 序列化）。
//
// 登录成功后，租户信息由
// `fetchPersonalTenantInfo`（POST platform/v2/sysUser/self）补全后组装 WarrenqToken，
// 交给调用方走现有 token 存储链路（setExplicitToken + syncGildataSession）。

import { ApiError, requestJson, type RequestOptions } from "../../shared/lib/io";
import { md5 } from "../../shared/lib/md5";
import type { TenantSelfEnvelope, WarrenqToken } from "./types";

/** 网关应用标识（与 warrenq / module-oauth 一致） */
export const APP_CODE = "d2583cad7c7062390192723be55a2f1b";
/** OAuth 客户端凭据（base64 的 sa-client-site:qWer@1234），个人登录这类公开接口使用 */
export const LOGIN_CLIENT_AUTHORIZATION = "c2EtY2xpZW50LXNpdGU6cVdlckAxMjM0";

/** 注册固定入参：阿里云授权码（个人用户） */
export const REGISTER_AUTH_CODE = "GERENYONGHU";
/** 注册渠道 id：测试/开发 283052068914048，生产 284914633656848（可用 env 覆盖） */
export const REGISTER_CHANNEL_ID =
  import.meta.env.VITE_REGISTER_CHANNEL_ID || "283052068914048";

/** 个人登录/注册接口整体超时（测试环境网关慢，对齐旧登录的 30s） */
const PERSONAL_API_TIMEOUT_MS = 30_000;

/* ------------------------------ 密码加密 ------------------------------ */

/** 后端约定密码加密：XOR（key=0x12）后 `CV16` 前缀（与源 encodeSecret 一致）。 */
export function encodeSecret(password: string): string {
  const keyVal = parseInt("0x12", 16);
  const arr: number[] = [password.length ^ keyVal];
  for (let j = 0; j < password.length; j++) {
    arr.push(password.charCodeAt(j) ^ keyVal);
  }
  arr.push(keyVal);
  return `CV16${arr.join("%")}`;
}

/** 密码解密（「记住密码」回填用，与源 decodeSecret 一致，单元素口径）。 */
export function decodeSecret(encoded: string): string {
  const parts = encoded.split("CV16");
  if (parts.length !== 2) throw new Error("Invalid encoded string format");
  const arr = parts[1].split("%").map(Number);
  const keyVal = arr.pop() ?? 0;
  const decoded: string[] = [];
  for (let i = 0; i < arr.length; i += arr[i % (arr.length - 1)] + 1) {
    const eleLength = arr[i] ^ keyVal;
    const chars: string[] = [];
    for (let j = 1; j <= eleLength; j++) {
      chars.push(String.fromCharCode(arr[i + j] ^ keyVal));
    }
    decoded.push(chars.join(""));
  }
  return decoded[0] ?? "";
}

/* ------------------------------ white-signature ------------------------------ */

/** 与 warrenq 的 DUtils.isEmptyNull 对齐：空对象/空数组/空串视为「没有具体参数」。 */
function isEmptyParams(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

/**
 * 生成网关强制校验的白名单签名头（white / white-signature）。
 * - 签名原文口径与源项目一致：`相对 baseURL（/cloudtest）` 的路径（如
 *   `/platform/v2/sso/login/personal/pwd`）或 JSON body 序列化结果；
 * - 空参数（含 {}）用去 query 的 URL 路径，与 warrenq 的 sysUser/self 口径一致。
 */
function whiteSignatureHeaders(
  signPath: string,
  body?: unknown,
): Record<string, string> {
  let encryptData: unknown = body;
  if (isEmptyParams(encryptData)) {
    encryptData = signPath.split("?")[0];
  } else if (typeof encryptData !== "string") {
    encryptData = JSON.stringify(encryptData);
  }
  const timestamp = Date.now();
  return {
    "white-signature": md5(`${encryptData}#${timestamp}`),
    white: String(timestamp),
  };
}

/** 公开接口通用头：客户端凭据 + 应用标识（登录/注册不携带既有令牌）。 */
function publicHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: LOGIN_CLIENT_AUTHORIZATION,
    appCode: APP_CODE,
    ...extra,
  };
}

/* ------------------------------ 响应类型 ------------------------------ */

export interface PersonalLoginResult {
  accessToken: string;
  notice?: string;
}

/** 网关统一响应体（Rsp） */
export interface PersonalRsp<T = unknown> {
  success?: boolean;
  code?: number | string;
  /** 该网关用 msg */
  msg?: string;
  message?: string;
  data?: T | null;
}

/** 只判断成功与否；失败抛出响应体（含 code/message/msg）供上层提示。 */
function assertSuccess(response: PersonalRsp): void {
  if (response?.success || response?.code === 0) return;
  throw response;
}

/** 从接口异常中提取错误信息（该网关用 msg 字段，兼容 message/axios 形态）。 */
export function getPersonalErrorMessage(error: unknown, fallback = "操作失败，请稍后重试"): string {
  if (error instanceof ApiError) {
    const body = error.body as PersonalRsp | null;
    return body?.msg || body?.message || (error.status === 0 ? error.message : fallback);
  }
  if (error instanceof Error && error.message && !(error instanceof TypeError)) {
    if (!("code" in (error as object))) return error.message;
  }
  const err = error as {
    response?: { data?: { message?: string; msg?: string } | string };
    message?: string;
    msg?: string;
    code?: number | string;
  };
  const data = err?.response?.data;
  if (typeof data === "string" && data.trim()) return data.trim();
  const nested = typeof data === "object" && data !== null ? data : undefined;
  return nested?.message || nested?.msg || err?.msg || err?.message || fallback;
}

/* ------------------------------ 登录 ------------------------------ */

/** 上游相对路径（签名原文口径，相对 /cloudtest） */
const REGISTER_SMS_CODE_SIGN_PATH = "/platform/v2/apply/sendSmsCode";
const REGISTER_SIGN_PATH = "/platform/v2/apply/registerAccount";

type TerminalLoginCredentials =
  | { loginName: string; password: string; checkCode: null }
  | { loginName: string; password: null; checkCode: string };

/** 终端网关先获取服务器列表和公钥，再加密并提交登录。 */
export function personalLogin(
  credentials: TerminalLoginCredentials,
  opts: RequestOptions = {},
): Promise<PersonalLoginResult> {
  return requestJson<PersonalLoginResult>("POST", "/api/gildata/login", credentials, {
    timeoutMs: 35_000,
    ...opts,
    token: null,
  });
}

/** 发送登录短信验证码，由终端网关转发到 checkcodeget。 */
export function sendLoginSmsCode(
  mobile: string,
  opts: RequestOptions = {},
): Promise<void> {
  return requestJson<void>("POST", "/api/gildata/login/sms-code", { mobile }, {
    timeoutMs: PERSONAL_API_TIMEOUT_MS,
    ...opts,
    token: null,
  });
}

/* ------------------------------ 注册 ------------------------------ */

export interface RegisterFormPayload {
  /** 手机号，同时作为登录账号 */
  userMobile: string;
  /** 用户姓名 */
  userRealName: string;
  /** 机构名称（表单必填，直接作为接口的 userCompany） */
  userCompany: string;
  /** 明文密码（内部加密后提交） */
  userPassword: string;
  /** 6 位数字验证码 */
  verificationCode: string;
  /** 邮箱（选填） */
  userEmail?: string;
}

/** 发送注册短信验证码：POST {base}/platform/v2/apply/sendSmsCode。 */
export async function sendRegisterSmsCode(
  userMobile: string,
  opts: RequestOptions = {},
): Promise<void> {
  const body = {
    userMobile,
    validFlag: false,
    scene: "REGISTER" as const,
    channelId: REGISTER_CHANNEL_ID,
  };
  const response = await requestJson<PersonalRsp>(
    "POST",
    "/api/upstream/platform/apply/sendSmsCode",
    body,
    {
      timeoutMs: PERSONAL_API_TIMEOUT_MS,
      ...opts,
      token: null,
      headers: publicHeaders(whiteSignatureHeaders(REGISTER_SMS_CODE_SIGN_PATH, body)),
    },
  );
  assertSuccess(response);
}

/** 个人注册并开通：POST {base}/platform/v2/apply/registerAccount。 */
export async function registerAccount(
  data: RegisterFormPayload,
  opts: RequestOptions = {},
): Promise<void> {
  const payload: Record<string, unknown> = {
    authCode: REGISTER_AUTH_CODE,
    userRealName: data.userRealName,
    userMobile: data.userMobile,
    verificationCode: data.verificationCode,
    userCompany: data.userCompany,
    userPassword: encodeSecret(data.userPassword),
    cardFlag: false,
    channelId: REGISTER_CHANNEL_ID,
  };
  if (data.userEmail) payload.userEmail = data.userEmail;
  const response = await requestJson<PersonalRsp>(
    "POST",
    "/api/upstream/platform/apply/registerAccount",
    payload,
    {
      timeoutMs: PERSONAL_API_TIMEOUT_MS,
      ...opts,
      token: null,
      headers: publicHeaders(whiteSignatureHeaders(REGISTER_SIGN_PATH, payload)),
    },
  );
  assertSuccess(response);
}

/* ------------------------------ 租户信息补全 ------------------------------ */

/**
 * 用 access_token 拉租户信息（POST {base}/platform/v2/sysUser/self），
 * 组装现有 token 链路需要的 WarrenqToken（userId/tenantId/userName/tenantCode）。
 * 签名口径：空参 {} 用 URL 路径（与 warrenq 一致）。
 */
export async function fetchPersonalTenantInfo(
  accessToken: string,
  opts: RequestOptions = {},
): Promise<WarrenqToken> {
  const body = await requestJson<TenantSelfEnvelope>(
    "POST",
    "/api/upstream/platform/sysUser/self",
    {},
    {
      timeoutMs: PERSONAL_API_TIMEOUT_MS,
      ...opts,
      token: null,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...whiteSignatureHeaders("/platform/v2/sysUser/self", {}),
      },
    },
  );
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

/* ------------------------------ 退出登录 ------------------------------ */

/**
 * 服务端登出（POST {base}/oauth/v2/logout，走网关 oauthroot 族）。
 * 语义对标源 `gildata-personal-center/src/api/login.ts#oauthLogout`：
 * 失效服务端会话令牌（当前令牌由 io 层自动注入 Authorization），
 * 失败不阻塞本地登出（调用方 catch 后继续清理本地态）。
 * 签名口径：空参 {} 用路径原文（与 warrenq 的 sysUser/self 一致）。
 */
export async function oauthLogout(opts: RequestOptions = {}): Promise<void> {
  const body = await requestJson<PersonalRsp<unknown>>(
    "POST",
    "/api/upstream/oauthroot/logout",
    {},
    {
      timeoutMs: PERSONAL_API_TIMEOUT_MS,
      ...opts,
      headers: {
        appCode: APP_CODE,
        ...whiteSignatureHeaders("/oauth/v2/logout", {}),
      },
    },
  );
  if (body && body.success === false && body.code !== 0) throw body;
}
