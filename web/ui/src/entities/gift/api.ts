// 问卷 gift 批量封装：form/check/trigger/template-preview。
// 全经 server 单一入口 `/api/upstream/terminal/...` 转发到 `{origin}/terminalWQ/...`，
// token 由正式登录显式 token 注入，缺头时 server 内存会话兜底（`authorization` 原样透传）。
// 口径对标源 `ui/src/ui/views/survey/survey-api.ts` + `api/ai-point-activity.ts`。

import { requestJson, withQuery, type RequestOptions } from "../../shared/lib/io";
import { field } from "../../api/types";
import type { GiftDetailEntry, GiftDetailPage, GiftEnvelope, GiftForm } from "./types";

const BASE = "/api/upstream/terminal/ai-point/gift/activity";

function isValidEventCode(v: string): boolean {
  const t = v.trim();
  return t.length > 0 && t.length <= 64 && /^[A-Za-z0-9_]+$/.test(t);
}

function isValidTemplateId(v: string): boolean {
  const t = v.trim();
  return t.length > 0 && t.length <= 64 && /^[A-Za-z0-9_:-]+$/.test(t);
}

/** 解包上游 envelope：业务失败抛 message，成功返回 data。 */
export function unwrapGiftData<T>(body: unknown): T {
  const envelope = (body ?? {}) as GiftEnvelope<T>;
  const code = envelope.code ?? 0;
  const errorCode = envelope.errorCode ?? 0;
  if (code !== 0 || errorCode !== 0) {
    throw new Error(envelope.message || `请求失败（code=${code},errorCode=${errorCode}）`);
  }
  return envelope.data as T;
}

/** 加载活动问卷表单定义。 */
export async function loadGiftForm(eventCode: string, opts: RequestOptions = {}): Promise<GiftForm> {
  if (!isValidEventCode(eventCode)) throw new Error("eventCode 参数无效");
  const data = await requestJson<unknown>(
    "GET",
    withQuery(`${BASE}/form`, { eventCode: eventCode.trim() }),
    undefined,
    opts,
  );
  return unwrapGiftData<GiftForm>(data);
}

/** 问卷调研活动编码（余额不足徽标“立即参与”用）。 */
export const SURVEY_202609_1_EVENT_CODE = "SURVEY_202609_1" as const;

/** 活动校验响应体（后端 envelope）。 */
export interface GiftActivityCheckBody {
  code?: number;
  errorCode?: number;
  message?: string;
  /** 显示开关：true=显示“立即参与”；兼容后端可能的 `{ data: boolean }` 包裹形态。 */
  data?: boolean | { data?: boolean } | null;
}

type CacheEntry = { visible: boolean; expiresAt: number };

const CACHE_TTL_MS = 5_000;
/** 同一 eventCode 两次实际请求的最小间隔（限流）。 */
const RATE_LIMIT_MS = 2_000;

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<boolean>>();
/** 最近一次实际发请求的时间戳（限流用）。 */
const lastRequestAt = new Map<string, number>();
/**
 * 长期否定记忆：同一 eventCode 明确返回过 `data=false`
 *（已提交/已领取）则内存常驻 false，不再发请求（页面生命周期内有效）。
 */
const negativeForever = new Set<string>();

/** 清空活动校验缓存（含限流戳与长期否定记忆，单测用）。 */
export function clearGiftActivityCache(): void {
  cache.clear();
  inflight.clear();
  lastRequestAt.clear();
  negativeForever.clear();
}

/**
 * 纯函数：从响应体解析“是否显示”。
 * - `data === true` → true；
 * - `data = { data: true }`（双层包裹）→ true；
 * - 其余（含 false/缺失/异形）→ false（fail-closed）。
 */
export function parseGiftActivityVisible(body: GiftActivityCheckBody | null | undefined): boolean {
  if (!body || typeof body !== "object") {
    return false;
  }
  const data = (body as GiftActivityCheckBody).data;
  if (data === true) {
    return true;
  }
  if (data && typeof data === "object" && (data as { data?: unknown }).data === true) {
    return true;
  }
  return false;
}

/** 明确的 false 形态：`data=false` 或兼容包裹 `{ data: false }`；缺失/异形不算。 */
function isExplicitFalse(data: unknown): boolean {
  if (data === false) {
    return true;
  }
  return !!data && typeof data === "object" && (data as { data?: unknown }).data === false;
}

/**
 * 查询活动是否可展示（“立即参与”显示开关）。
 * - 检出即调：无防抖延迟，立即请求；
 * - 限流：同一 eventCode 实际请求 2s/次，窗内调用复用过期快照或 fail-closed，不发新请求；
 * - 长期记忆：成功返回明确 `data=false` 则内存常驻 false，不再请求；
 * - 失败（网络/鉴权/异形体）：返回 false（fail-closed，不打断主流程），不写缓存；
 * - `data=true` 带 5s 内存缓存 + 在途去重。
 */
export async function checkGiftActivityVisible(eventCode: string, opts: RequestOptions = {}): Promise<boolean> {
  const key = (eventCode ?? "").trim() || SURVEY_202609_1_EVENT_CODE;
  // 长期否定：已确认 false，常驻内存不再请求。
  if (negativeForever.has(key)) {
    return false;
  }
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.visible;
  }
  const ongoing = inflight.get(key);
  if (ongoing) {
    return ongoing;
  }
  // 2s 限流：距上次实际请求不足 2s，不发新请求——有过期快照用快照，否则 fail-closed。
  const lastAt = lastRequestAt.get(key) ?? 0;
  if (now - lastAt < RATE_LIMIT_MS) {
    return hit?.visible ?? false;
  }
  lastRequestAt.set(key, now);
  const task = (async (): Promise<boolean> => {
    try {
      const body = await requestJson<unknown>(
        "GET",
        withQuery(`${BASE}/check`, { eventCode: key }),
        undefined,
        opts,
      );
      const visible = parseGiftActivityVisible(body as GiftActivityCheckBody);
      const data = (body as GiftActivityCheckBody | null)?.data;
      if (!visible && isExplicitFalse(data)) {
        // 明确 false：长期记入内存，不再请求。
        negativeForever.add(key);
      } else {
        cache.set(key, { visible, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      return visible;
    } catch {
      return false;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, task);
  return task;
}

/** 提交问卷并触发积分发放，返回发放聚粒数（0=答案已存、发放待兜底）。 */
export async function triggerGiftEvent(
  eventCode: string,
  fields: Record<string, string | string[] | number>,
  opts: RequestOptions = {},
): Promise<number> {
  if (!isValidEventCode(eventCode)) throw new Error("eventCode 参数无效");
  const data = await requestJson<unknown>(
    "POST",
    `${BASE}/event-trigger`,
    { eventCode: eventCode.trim(), fields },
    opts,
  );
  return Number(unwrapGiftData<unknown>(data));
}

/** 后台模板预览（发布前效果预览，不提交、不发积分）。 */
export async function loadGiftTemplatePreview(
  templateId: string,
  opts: RequestOptions = {},
): Promise<GiftForm> {
  if (!isValidTemplateId(templateId)) throw new Error("templateId 参数无效");
  const data = await requestJson<unknown>(
    "GET",
    `${BASE}/template/preview/${encodeURIComponent(templateId.trim())}`,
    undefined,
    opts,
  );
  return unwrapGiftData<GiftForm>(data);
}

/** 赠送/增购详情基址（参照新版：`terminalWQ/ai-point/gift/user/self/*`，`{pageNum,pageSize}`）。 */
const SELF_BASE = "/api/upstream/terminal/ai-point/gift/user/self";

function normalizeGiftDetail(row: unknown): GiftDetailEntry {
  const o = (row ?? {}) as Record<string, unknown>;
  return {
    taskName: String(field<string>(o, "taskName", "task_name") ?? ""),
    // 上游 `points` 为 `"1000/1000"` 字符串：原样展示，禁止 `Number()`（`Number("1000/1000")` 会变 0）。
    points: String(field<string | number>(o, "points") ?? ""),
    sendTime: String(field<string>(o, "sendTime", "send_time") ?? ""),
    expireTime: String(field<string>(o, "expireTime", "expire_time") ?? ""),
    statusName: String(field<string>(o, "statusName", "status_name") ?? ""),
  };
}

function unwrapGiftPage(body: unknown): GiftDetailPage {
  // 兼容 terminal `{code,errorCode,data:{records,total}}` 与 platform `{success,code,data}` 双信封。
  const env = (body ?? {}) as {
    code?: number;
    errorCode?: number;
    success?: boolean;
    message?: string;
    data?: unknown;
  };
  if (env.success === false) throw new Error(env.message || "请求失败");
  if (env.code !== undefined && env.code !== 0 && env.code !== 200) {
    throw new Error(env.message || `请求失败（code=${env.code}）`);
  }
  if (env.errorCode !== undefined && env.errorCode !== 0) {
    throw new Error(env.message || `请求失败（errorCode=${env.errorCode}）`);
  }
  const data = (env.data ?? {}) as {
    data?: unknown;
    records?: unknown[];
    rows?: unknown[];
    list?: unknown[];
    total?: number | string;
    totalCount?: number | string;
  };
  const inner = ((data as { data?: unknown }).data ?? data) as {
    records?: unknown[];
    rows?: unknown[];
    list?: unknown[];
    total?: number | string;
    totalCount?: number | string;
  };
  const list = inner.records ?? inner.rows ?? inner.list ?? [];
  const totalRaw = inner.total ?? inner.totalCount ?? 0;
  // 上游 `total` 为字符串（如 `"1"`）：转 number，NaN 回 0。
  const totalNum = typeof totalRaw === "number" ? totalRaw : Number(String(totalRaw ?? "").trim());
  return {
    records: list.map(normalizeGiftDetail),
    total: Number.isFinite(totalNum) ? totalNum : 0,
  };
}

/** 活动赠送明细（弹窗用，`POST /ai-point/gift/user/self/list`）。 */
export async function fetchGiftSelfList(
  pageNum: number,
  pageSize: number,
  opts: RequestOptions = {},
): Promise<GiftDetailPage> {
  const body = await requestJson<unknown>(
    "POST",
    `${SELF_BASE}/list`,
    { pageNum, pageSize },
    opts,
  );
  return unwrapGiftPage(body);
}

/** 增购明细（弹窗用，`POST /ai-point/gift/user/self/buy`）。 */
export async function fetchPurchasedSelfList(
  pageNum: number,
  pageSize: number,
  opts: RequestOptions = {},
): Promise<GiftDetailPage> {
  const body = await requestJson<unknown>(
    "POST",
    `${SELF_BASE}/buy`,
    { pageNum, pageSize },
    opts,
  );
  return unwrapGiftPage(body);
}

/** 日期显示：空→`—`，`YYYY-MM-DD`原样，`YYYY-MM-DD HH:mm:ss`/时间戳取日期段（参照新版 `I()`）。 */
export function formatGiftDate(v: string): string {
  if (!v) return "—";
  const t = v.trim();
  if (!t) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  if (/^\d{10,13}$/.test(t)) {
    const ms = t.length === 10 ? Number(t) * 1000 : Number(t);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "—";
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  return t;
}
