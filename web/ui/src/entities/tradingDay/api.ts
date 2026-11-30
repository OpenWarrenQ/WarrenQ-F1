// 交易日历接口（release ui/src/ui/api/trading-day.ts + terminal.ts 原样逻辑，传输层改走本仓库同源透传）。
//
// 请求链：POST /api/upstream/terminal/ds/http/report/query
//   → web/server 原样透传 → {origin}/terminalWQ/ds/http/report/query
//   （对齐源 /plugins/gildata/terminal-query → GILDATA_FRONT_BASE_URL 同路径）。
// 鉴权对齐源 terminal.ts：Authorization Bearer + HMAC-SHA256 Signature + timestamp。
// 语义与源一致：网络/超时/业务失败（703 等）一律按东八区周一到周五兜底。
import { requestJson, type RequestOptions } from "../../shared/lib/io";
import { getExplicitToken } from "../../shared/lib/io";
import {
  TRANSACTION_DAY_API,
  buildEast8DateList,
  buildTransactionDayPayload,
  collectArrayRowTradingDays,
  extractRowsPayload,
  formatEast8Date,
  getTransactionDayError,
  isEast8DateStr,
  isEast8WeekdayTradingDay,
  judgeObjectRow,
  judgeTransactionDayResponse,
} from "./types";

export const DEFAULT_TRADING_CALENDAR_API = TRANSACTION_DAY_API;

/** 同源透传路径（web/server terminal 族 → {origin}/terminalWQ/...）。 */
export const TERMINAL_REPORT_QUERY_PATH =
  "/api/upstream/terminal/ds/http/report/query";

export interface TradingDayOptions {
  /** 覆盖默认 ApiName，默认 WarrenQ.Calendar.Financial.TransactionDayJudgeReport */
  apiName?: string;
  /** 覆盖透传路径（默认 TERMINAL_REPORT_QUERY_PATH）。 */
  endpoint?: string;
}

export type TerminalQueryPayload = Record<string, unknown>;

export interface TerminalQueryResponse<T = unknown> {
  data?: {
    rows?: T[];
    [key: string]: unknown;
  };
  rows?: T[];
  [key: string]: unknown;
}

/** 构建基础 payload（ai-data-front 约定，原样）。 */
export function buildBasePayload(apiName: string): TerminalQueryPayload {
  return {
    ApiName: apiName,
    WriteType: "json2",
    Compress: "false",
  };
}

async function getSignature(timestamp: number, token: string): Promise<string> {
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(token),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, enc.encode(String(timestamp)));
    return Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return "";
  }
}

async function resolveToken(explicit?: string | null): Promise<string | undefined> {
  if (explicit !== undefined) return explicit ?? undefined;
  const manual = getExplicitToken();
  if (manual) return manual;
  return undefined;
}

/**
 * 通用 terminalWQ POST 查询（对齐源 postTerminalQuery，不引入签名/中间件/重试之外的逻辑）。
 * token 无会话时不带头（与 io 默认行为一致），由 isTradingDay 兜底。
 */
export async function postTerminalQuery<T = unknown>(
  payload: TerminalQueryPayload,
  opts?: { endpoint?: string; token?: string | null },
): Promise<TerminalQueryResponse<T>> {
  const url = opts?.endpoint ?? TERMINAL_REPORT_QUERY_PATH;
  const token = await resolveToken(opts?.token);
  const headers: Record<string, string> = {};
  if (token) {
    const timestamp = Date.now();
    const signature = await getSignature(timestamp, token);
    // 对齐源 authMiddleware：Bearer + Signature + timestamp。
    headers["Authorization"] = `Bearer ${token}`;
    headers["Signature"] = signature;
    headers["timestamp"] = String(timestamp);
  }
  const reqOpts: RequestOptions = { token: null, headers, timeoutMs: 10_000 };
  const data = await requestJson<TerminalQueryResponse<T>>("POST", url, payload, reqOpts);
  if (data === undefined || data === null) {
    throw new Error("postTerminalQuery empty response");
  }
  return data;
}

function formatDate(date: string | Date): string {
  if (typeof date === "string") {
    // 接受 YYYY-MM-DD 或 YYYY/MM/DD，归一化为 YYYY-MM-DD
    const normalized = date.replace(/\//g, "-").slice(0, 10);
    if (isEast8DateStr(normalized)) return normalized;
    // 尝试 Date 解析后按东八区格式化（禁止 toISOString，那是 UTC）
    const d = new Date(date);
    if (!Number.isNaN(d.getTime())) return formatEast8Date(d);
    return normalized;
  }
  // Date -> 东八区 YYYY-MM-DD（避免 UTC 偏移导致跨天）
  return formatEast8Date(date);
}

function extractRows<T>(res: unknown): T[] {
  if (!res || typeof res !== "object") return [];
  const obj = res as Record<string, unknown>;
  // 兼容 { data: { rows: [] } } 与 { rows: [] } 与 { data: [] }
  if (Array.isArray(obj.rows)) return obj.rows as T[];
  if (obj.data) {
    if (Array.isArray((obj.data as Record<string, unknown>).rows))
      return (obj.data as Record<string, unknown>).rows as T[];
    if (Array.isArray(obj.data)) return obj.data as T[];
  }
  return [];
}

function isRowTradingDay(row: Record<string, unknown>): boolean | null {
  // 对象行标记字段（含 tradingdateflag 小写变体），实现见 types
  return judgeObjectRow(row);
}

/**
 * 区间周一到周五兜底集合：非正常数据时按东八区工作日近似。
 * 端点非法时返回空集（不抛错，避免兜底本身再炸调用方）。
 */
function weekdaySetForRange(begin: string, end: string): Set<string> {
  try {
    const dates = buildEast8DateList(begin, end);
    return new Set(dates.filter((d) => isEast8WeekdayTradingDay(d)));
  } catch {
    return new Set<string>();
  }
}

function buildTradingDayPayload(dateStr: string, apiName: string): Record<string, unknown> {
  if (apiName === TRANSACTION_DAY_API) {
    return buildTransactionDayPayload(dateStr, apiName) as Record<string, unknown>;
  }
  // 兼容旧 FundCalendar 等 BeginDate/EndDate 形态
  return {
    ...buildBasePayload(apiName),
    BeginDate: dateStr,
    EndDate: dateStr,
  };
}

/**
 * 判断指定日期是否为交易日
 * WarrenQ.Calendar.Financial.TransactionDayJudgeReport：通过 AppointedDateList 单日查询，
 * 数组行按 columnmeta.tradingdateflag 列判定；兼容旧 FundCalendar 的 rows 非空即交易日规则。
 */
export async function isTradingDay(
  date: string | Date,
  opts: TradingDayOptions = {},
): Promise<boolean> {
  const dateStr = formatDate(date);
  const apiName = opts.apiName ?? DEFAULT_TRADING_CALENDAR_API;

  let res: unknown;
  try {
    const payload = buildTradingDayPayload(dateStr, apiName);
    res = await postTerminalQuery(payload, { endpoint: opts.endpoint });
  } catch {
    // 网络/超时等非正常数据：按东八区周一到周五兜底（对齐后端 weekday 降级）
    return isEast8WeekdayTradingDay(dateStr);
  }

  // 业务失败（token 失效 code=703/无权限等）：按周一到周五兜底，
  // 否则周末断鉴权会误显示盘中、工作日会误显示休市。
  if (apiName === TRANSACTION_DAY_API) {
    const err = getTransactionDayError(res);
    if (err) return isEast8WeekdayTradingDay(dateStr);
  }

  // 统一判定：数组行（含 columnmeta 定位）优先，其次对象行
  const judged = judgeTransactionDayResponse(res);
  if (judged !== null) return judged;

  const rows = extractRows<Record<string, unknown>>(res);
  if (rows.length === 0) return false;
  // 优先按行内交易日标记判断
  for (const r of rows) {
    const rowJudged = isRowTradingDay(r);
    if (rowJudged !== null) return rowJudged;
  }
  // 无明确标记时，按 FundCalendar 旧规则：有数据即交易日
  return rows.length > 0;
}

/**
 * 批量判断：返回交易日集合，便于一次性渲染日历
 * WarrenQ 接口按 AppointedDateList 批量传入
 */
export async function fetchTradingDaySet(
  beginDate: string | Date,
  endDate: string | Date,
  opts: TradingDayOptions = {},
): Promise<Set<string>> {
  const apiName = opts.apiName ?? DEFAULT_TRADING_CALENDAR_API;
  const b = formatDate(beginDate);
  const e = formatDate(endDate);

  // 生成区间日期列表（用于 AppointedDateList，东八区纯日历运算）
  const dates: string[] =
    apiName === TRANSACTION_DAY_API ? buildEast8DateList(b, e) : [];

  const payload =
    apiName === TRANSACTION_DAY_API
      ? (buildTransactionDayPayload(dates.length ? dates : [b], apiName) as Record<
          string,
          unknown
        >)
      : {
          ...buildBasePayload(apiName),
          BeginDate: b,
          EndDate: e,
        };

  let res: unknown;
  try {
    res = await postTerminalQuery(payload, { endpoint: opts.endpoint });
  } catch {
    // 网络/超时等非正常数据：按东八区周一到周五兜底
    return weekdaySetForRange(b, e);
  }

  // 业务失败（code=703 等）：按周一到周五兜底，避免空集合渲染成"全部休市"
  if (apiName === TRANSACTION_DAY_API) {
    const err = getTransactionDayError(res);
    if (err) return weekdaySetForRange(b, e);
  }

  const set = new Set<string>();

  // 数组行（真实响应形态）：按 columnmeta 定位日期列与标记列，仅收录交易日
  const { rows: rawRows, columnmeta } = extractRowsPayload(res);
  if (rawRows && rawRows.some((r) => Array.isArray(r))) {
    for (const d of collectArrayRowTradingDays(rawRows, columnmeta)) set.add(d);
    // 数组行存在时以数组路径为准（即使集合为空：非交易日区间即空集）
    if (rawRows.length > 0) return set;
  }

  const rows = extractRows<Record<string, unknown>>(res);
  for (const r of rows) {
    const judged = isRowTradingDay(r);
    // 仅收录交易日
    if (judged === false) continue;
    const record = r as Record<string, unknown>;
    const d =
      (record.AppointedDate as string) ??
      (record.appointdate as string) ??
      (record.calendardate as string) ??
      (record.date as string) ??
      (record.CalDate as string) ??
      (record.DataDate as string);
    if (typeof d === "string" && d) set.add(d.slice(0, 10));
    else if (judged === true && record.AppointedDate)
      set.add(String(record.AppointedDate).slice(0, 10));
  }
  return set;
}
