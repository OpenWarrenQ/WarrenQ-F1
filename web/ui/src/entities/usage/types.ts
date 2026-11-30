// 用量域线形类型：对标源 `usage-management.ts` IUsageData/UsageDetailEntry。
// 读字段走 `field()` 兼容 camel/snake。
import { field } from "../../api/types";

export interface UsageOverview {
  totalPoints: number;
  totalConsumePoints: number;
  totalLeftPoints: number;
  activityGiftPoints: number;
  activityGiftConsumePoints: number;
  activityGiftLeftPoints: number;
  purchasedPoints: number;
  purchasedConsumePoints: number;
  purchasedLeftPoints: number;
}

export interface UsageDetailEntry {
  /** 问答 ID（源 `questionId`，兼容 `id`）。 */
  questionId: string;
  /** 聚粒消耗（源 `pointsConsume`，兼容 `credits`）。 */
  pointsConsume: number;
  /** 创建时间（参照新版 `questionStartTime`，兼容旧 `createTime/time/question_start_time`）。 */
  questionStartTime: string;
  /** 更新时间（参照新版 `questionEndTime`，兼容 `updateTime/question_end_time`）。 */
  questionEndTime: string;
  /** 旧消费类型（已下线，仅兼容旧渲染，参照新版已取消该列）。 */
  callingTypeName?: string;
  /** 旧创建时间（兼容旧渲染）。 */
  createTime?: string;
}

/** 明细时间范围（源 DateRangeMap 口径：24h=1/7d=2/1m=3/all=4）。 */
export type UsageDateRange = "24h" | "7d" | "1m" | "all";

export const USAGE_TIME_RANGE: Record<UsageDateRange, number> = {
  "24h": 1,
  "7d": 2,
  "1m": 3,
  all: 4,
};

export function normalizeUsageOverview(body: unknown): UsageOverview {
  // 上游信封 `data.data` 双层（源 `usage-management.ts:fetchUsageData` 口径）。
  const outer = (body ?? {}) as { data?: unknown };
  const mid = (outer.data ?? {}) as { data?: unknown };
  const inner = ((mid.data ?? mid) as Record<string, unknown>) ?? {};
  const num = (camel: string): number => {
    const v = field<number>(inner, camel);
    return typeof v === "number" ? v : 0;
  };
  return {
    totalPoints: num("totalPoints"),
    totalConsumePoints: num("totalConsumePoints"),
    totalLeftPoints: num("totalLeftPoints"),
    activityGiftPoints: num("activityGiftPoints"),
    activityGiftConsumePoints: num("activityGiftConsumePoints"),
    activityGiftLeftPoints: num("activityGiftLeftPoints"),
    purchasedPoints: num("purchasedPoints"),
    purchasedConsumePoints: num("purchasedConsumePoints"),
    purchasedLeftPoints: num("purchasedLeftPoints"),
  };
}

export function normalizeUsageDetail(row: unknown): UsageDetailEntry {
  const o = (row ?? {}) as Record<string, unknown>;
  const start =
    field<string>(o, "questionStartTime", "question_start_time") ??
    field<string>(o, "createTime", "create_time") ??
    field<string>(o, "time") ??
    "";
  const end =
    field<string>(o, "questionEndTime", "question_end_time") ??
    field<string>(o, "updateTime", "update_time") ??
    "";
  return {
    questionId: String(field<string | number>(o, "questionId", "question_id") ?? field<string | number>(o, "id") ?? ""),
    pointsConsume: field<number>(o, "pointsConsume", "points_consume") ?? field<number>(o, "credits") ?? 0,
    questionStartTime: start,
    questionEndTime: end,
    callingTypeName: field<string>(o, "callingTypeName", "calling_type_name") ?? field<string>(o, "model") ?? "",
    createTime: start,
  };
}

/** 空时间显示 `—`；`YYYY-MM-DD` 原样，其余精确到秒（真页直接展示原文 `YYYY-MM-DD HH:mm:ss`）。 */
export function formatUsageTime(v: string): string {
  if (!v) return "—";
  const t = v.trim();
  if (!t) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  // 纯数字时间戳转本地 `YYYY-MM-DD HH:mm:ss`。
  if (/^\d{10,13}$/.test(t)) {
    const ms = t.length === 10 ? Number(t) * 1000 : Number(t);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "—";
    const p = (n: number): string => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  const iso = t.replace("T", " ");
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})[ ](\d{2}:\d{2}(?::\d{2})?)/);
  if (m) {
    // `HH:mm` 缺秒时补 `:00`，保证精确到 ss。
    if (m[2].length === 5) return `${m[1]} ${m[2]}:00`;
    return `${m[1]} ${m[2].slice(0, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return iso.slice(0, 19);
  return t;
}
