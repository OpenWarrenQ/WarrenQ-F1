// 账号域：复用正式登录显式 token（缺头时由 server 内存会话兜底）。
// 全经 server 单一入口转发（`platform` 族 → `{base}/platform/v2/*`），server 只做转发。
import { requestJson, type RequestOptions } from "../../shared/lib/io";
import { normalizeAccountInfo, type AccountInfo } from "./types";

const PLATFORM = "/api/upstream/platform";

/** 读接口统一 `Bearer`（源 `warrenq-login.ts` 第二步口径）。 */
function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

/** 账号信息（POST `/platform/sysUser/self` 空体，复用 `entities/auth` 第二步口径）。 */
export async function fetchAccountInfo(opts: RequestOptions = {}): Promise<AccountInfo> {
  const body = await requestJson<unknown>("POST", `${PLATFORM}/sysUser/self`, {}, withBearer(opts));
  const info = normalizeAccountInfo(body);
  if (!info.userId || !info.tenantId) throw new Error("无法从响应中解析账号信息");
  return info;
}
