// 登录日志域：经新增 `usercenter` 族转发（`{base}/usercenter/authuser/myloginlog`），token 复用现有登录注入。
// 口径对标源 `login-logs.ts:fetchLogs`（`{productCode:"WarrenQ_API",clientVersion:null}`）。
import { requestJson, type RequestOptions } from "../../shared/lib/io";
import { normalizeLoginLog, type LoginLogEntry } from "./types";

const USERCENTER = "/api/upstream/usercenter";

function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

/** 登录日志（源口径：POST 全量拉回，前端展示时间/IP/结果；分页本期前端不做，后端无分页参数）。 */
export async function fetchLoginLogs(opts: RequestOptions = {}): Promise<{ list: LoginLogEntry[]; total: number }> {
  const body = await requestJson<unknown>(
    "POST",
    `${USERCENTER}/authuser/myloginlog`,
    { productCode: "WarrenQ_API", clientVersion: null },
    withBearer(opts),
  );
  // 信封 `data.data.{list,size}`（源 `login-logs.ts` 口径）。
  const outer = (body ?? {}) as { data?: unknown };
  const mid = (outer.data ?? {}) as { data?: { list?: unknown[]; size?: number } };
  const inner = (mid.data ?? {}) as { list?: unknown[]; size?: number };
  const list = (inner.list ?? []).map(normalizeLoginLog);
  return { list, total: inner.size ?? list.length };
}
