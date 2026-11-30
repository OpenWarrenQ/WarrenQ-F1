// 用量域：经 `platform` 族转发（`{base}/platform/v2/points/*`），token 复用现有登录注入。
// 口径对标源 `usage-management.ts:fetchUsageData/fetchUsageDetails`。
import { requestJson, type RequestOptions } from "../../shared/lib/io";
import {
  USAGE_TIME_RANGE,
  normalizeUsageDetail,
  normalizeUsageOverview,
  type UsageDateRange,
  type UsageDetailEntry,
  type UsageOverview,
} from "./types";

const PLATFORM = "/api/upstream/platform";

function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

function unwrapData<T>(body: unknown): T {
  const envelope = (body ?? {}) as { success?: boolean; code?: number; message?: string; data?: unknown };
  if (envelope.success === false || (envelope.code !== undefined && envelope.code !== 0 && envelope.code !== 200)) {
    throw new Error(envelope.message || "请求失败");
  }
  return envelope.data as T;
}

/** 用量概览（GET `/points/overview`，信封 `data.data` 双层，见 types 归一）。 */
export async function fetchUsageOverview(opts: RequestOptions = {}): Promise<UsageOverview> {
  const body = await requestJson<unknown>("GET", `${PLATFORM}/points/overview`, undefined, withBearer(opts));
  return normalizeUsageOverview(body);
}

/** 用量明细（POST `/points/consume/page`，`{model:{timeRange},page:{current,pageSize}}`，MyBatis-Plus 口径，pageNum 已过期会被忽略）。 */
export async function fetchUsageDetails(
  range: UsageDateRange,
  pageNum: number,
  pageSize: number,
  opts: RequestOptions = {},
): Promise<{ rows: UsageDetailEntry[]; total: number }> {
  const body = await requestJson<unknown>(
    "POST",
    `${PLATFORM}/points/consume/page`,
    {
      model: { timeRange: USAGE_TIME_RANGE[range] },
      page: { current: pageNum, pageSize },
    },
    withBearer(opts),
  );
  const data = unwrapData<{ rows?: unknown[]; records?: unknown[]; list?: unknown[]; total?: number; totalCount?: number }>(body);
  // 兼容 `data.data.{rows,total}` 双层。
  const inner = ((data as { data?: { rows?: unknown[]; records?: unknown[]; list?: unknown[]; total?: number; totalCount?: number } })?.data ?? data) as {
    rows?: unknown[];
    records?: unknown[];
    list?: unknown[];
    total?: number;
    totalCount?: number;
  };
  const rows = inner.rows ?? inner.records ?? inner.list ?? [];
  const totalRaw = inner.total ?? inner.totalCount ?? 0;
  const total = typeof totalRaw === "number" && Number.isFinite(totalRaw) ? totalRaw : 0;
  return {
    rows: rows.map(normalizeUsageDetail),
    total,
  };
}
