/**
 * WarrenQ.Calendar.Financial.TransactionDayJudgeReport 输入输出类型（东八区）。
 * 后端唯一定义见 src/cron/transaction-day-types.ts，本文件为前端镜像（保持语义一致）。
 *
 * 约定：
 * - 所有日期字符串均为东八区（Asia/Shanghai）日历日期，格式 YYYY-MM-DD。
 * - DATE 列为 string，BOOLBOX 列为 boolean（兼容上游 1/0 或 "true"/"false"）。
 * - rows 为数组行，列顺序与 columnmeta key 顺序一致。
 */

export const TRANSACTION_DAY_API =
  "WarrenQ.Calendar.Financial.TransactionDayJudgeReport" as const;

/** 业务统一时区：东八区 */
export const EAST8_TZ = "Asia/Shanghai" as const;

/** 东八区日期字符串（YYYY-MM-DD） */
export const EAST8_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** TransactionDayJudgeReport 请求体 */
export type TransactionDayJudgeReportPayload = {
  ApiName: string;
  WriteType: "json";
  Compress: "false";
  AppointedDateList: string[];
  ExtParams: Record<string, unknown>;
};

/** 数组行：[日期串, 交易日标记, ...]，与 columnmeta key 顺序对齐 */
export type TransactionDayArrayRow = [
  date: string,
  flag: boolean | number | string,
  ...rest: unknown[],
];

/** 列元信息：{ jsonField: 列类型名 }，实测 { appointdate: "DATE", tradingdateflag: "BOOLBOX" } */
export type TransactionDayColumnMeta = Record<string, string>;

/** 报表体（上游裸回形态） */
export type TransactionDayJudgeReportBody = {
  name: string;
  attributes: {
    queryfound: string;
    numfound: string;
    reffound: string;
  };
  columnmeta: TransactionDayColumnMeta;
  rows: TransactionDayArrayRow[];
};

/** 上游响应：裸回或 { data: 报表体 } 包裹（两种实测都存在，解析时兼容） */
export type TransactionDayJudgeReportResponse =
  | TransactionDayJudgeReportBody
  | { data: TransactionDayJudgeReportBody };

const east8Formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: EAST8_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Date → 东八区 YYYY-MM-DD（禁止 toISOString().slice(0, 10)，那是 UTC，会在 0-8 点跨天） */
export function formatEast8Date(date: Date): string {
  return east8Formatter.format(date);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 严格校验 YYYY-MM-DD（含闰月/大月天数），非法返回 null */
export function parseEast8DateStr(s: string): { y: number; m: number; d: number } | null {
  if (!EAST8_DATE_RE.test(s)) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    return null;
  }
  return { y, m, d };
}

/** YYYY-MM-DD 是否为合法东八区日期串 */
export function isEast8DateStr(s: unknown): s is string {
  return typeof s === "string" && parseEast8DateStr(s) !== null;
}

/**
 * 东八区日期加减天（纯日历运算，不经 Date 时区解析，避免 new Date("YYYY-MM-DD") 的 UTC 陷阱）。
 * @throws 日期串非法时抛错
 */
export function addEast8Days(dateStr: string, days: number): string {
  const p = parseEast8DateStr(dateStr);
  if (!p) throw new Error(`invalid East8 date: ${dateStr}`);
  const t = Date.UTC(p.y, p.m - 1, p.d) + days * 86_400_000;
  const c = new Date(t);
  return `${c.getUTCFullYear()}-${pad2(c.getUTCMonth() + 1)}-${pad2(c.getUTCDate())}`;
}

/**
 * 生成闭区间日期列表（用于 AppointedDateList）。
 * end 早于 begin 时回退为 [begin]（对齐旧行为）。
 * @throws 端点非法时抛错
 */
export function buildEast8DateList(begin: string, end: string): string[] {
  if (!isEast8DateStr(begin)) throw new Error(`invalid East8 begin date: ${begin}`);
  if (!isEast8DateStr(end)) throw new Error(`invalid East8 end date: ${end}`);
  if (end < begin) return [begin];
  const out: string[] = [];
  for (let cur = begin; ; cur = addEast8Days(cur, 1)) {
    out.push(cur);
    if (cur === end) break;
  }
  return out;
}

/**
 * 东八区周一到周五兜底：上游非正常数据（703/网络异常等）时按工作日近似。
 * 周一~周五=true，周六日=false；与后端 `weekdayCheck` 对齐（节假日不识别）。
 * 纯日历运算，不经本地时区；非法日期串返回 false。
 */
export function isEast8WeekdayTradingDay(dateStr: string): boolean {
  const p = parseEast8DateStr(dateStr);
  if (!p) return false;
  const dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

/**
 * 构建请求体。AppointedDateList 逐项严格校验（YYYY-MM-DD），非法抛错。
 * 上游 DATE 列无时区语义：是什么东八区串，就查什么日期，原样返回。
 */
export function buildTransactionDayPayload(
  dates: string | string[],
  apiName = TRANSACTION_DAY_API,
): TransactionDayJudgeReportPayload {
  const list = Array.isArray(dates) ? dates : [dates];
  if (list.length === 0) throw new Error("AppointedDateList must not be empty");
  for (const d of list) {
    if (!isEast8DateStr(d)) throw new Error(`invalid East8 date in AppointedDateList: ${d}`);
  }
  return {
    ApiName: apiName,
    WriteType: "json",
    Compress: "false",
    AppointedDateList: [...list],
    ExtParams: {},
  };
}

/** 标量 → 三值布尔（null = 无法判定） */
export function coerceTradingFlag(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1 ? true : v === 0 ? false : null;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "true" || s === "1" || s === "是" || s === "交易日") return true;
    if (s === "false" || s === "0" || s === "否" || s === "非交易日" || s === "休市") return false;
  }
  return null;
}

/** 从 columnmeta key 中定位交易日标记列下标（key 如 tradingdateflag；列值 DATE/BOOLBOX 不参与匹配） */
export function locateTradingFlagIndex(columnmeta?: TransactionDayColumnMeta): number {
  if (!columnmeta) return -1;
  const keys = Object.keys(columnmeta);
  for (let i = 0; i < keys.length; i++) {
    if (/trading|transaction|trade/i.test(keys[i])) return i;
  }
  return -1;
}

/** 从 columnmeta key 中定位日期列下标（key 如 appointdate），找不到回退 0 */
export function locateDateIndex(columnmeta?: TransactionDayColumnMeta): number {
  if (!columnmeta) return 0;
  const keys = Object.keys(columnmeta);
  for (let i = 0; i < keys.length; i++) {
    if (/appoint|calendar|data.?date|^date$/i.test(keys[i])) return i;
  }
  return 0;
}

/**
 * 数组行 rows → 交易日判定（取首个可判定行）。
 * 无 columnmeta 时兜底取行尾元素（兼容只有 rows 的旧响应）。
 */
export function judgeArrayRows(
  rows: unknown[],
  columnmeta?: TransactionDayColumnMeta,
): boolean | null {
  const flagIdx = locateTradingFlagIndex(columnmeta);
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const v = flagIdx >= 0 ? row[flagIdx] : row[row.length - 1];
    const judged = coerceTradingFlag(v);
    if (judged !== null) return judged;
  }
  return null;
}

/**
 * 数组行 rows → 交易日集合（仅收录判定为交易日的日期）。
 * 日期列按 columnmeta 定位，取前 10 字符归一化为 YYYY-MM-DD。
 */
export function collectArrayRowTradingDays(
  rows: unknown[],
  columnmeta?: TransactionDayColumnMeta,
): Set<string> {
  const set = new Set<string>();
  const flagIdx = locateTradingFlagIndex(columnmeta);
  const dateIdx = locateDateIndex(columnmeta);
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const flagVal = flagIdx >= 0 ? row[flagIdx] : row[row.length - 1];
    if (coerceTradingFlag(flagVal) === false) continue;
    if (coerceTradingFlag(flagVal) === null) continue;
    const dateVal = row[dateIdx];
    if (typeof dateVal === "string" && EAST8_DATE_RE.test(dateVal.slice(0, 10))) {
      set.add(dateVal.slice(0, 10));
    }
  }
  return set;
}

/**
 * 检测上游业务错误包络（HTTP 200 但业务失败，如 token 失效 code=703、无权限 success="0"）。
 * 必须与"正常但空数据"区分：业务失败是"未知"，调用方应抛错走降级，而不是当成非交易日（休市）。
 * 仅用于 TransactionDayJudgeReport 响应（其他 ApiName 包络不一致，不调用）。
 * @returns null=无业务错误，否则为错误描述
 */
export function getTransactionDayError(res: unknown): string | null {
  if (res === null || res === undefined) return "empty response";
  if (typeof res === "string") return `non-JSON response: ${res.slice(0, 120)}`;
  if (typeof res !== "object") return "invalid response";
  const obj = res as Record<string, unknown>;
  const code = obj.code;
  if (typeof code === "number" && code !== 0) {
    const msg = typeof obj.msg === "string" ? obj.msg : "";
    return `upstream code=${code}${msg ? ` ${msg}` : ""}`;
  }
  // 注意上游同时下发 sucess（拼写如此）与 success，成功时均为 "1"
  const hasSuccess = "success" in obj || "sucess" in obj;
  if (hasSuccess) {
    const ok = [obj.success, obj.sucess].some((v) => v === "1" || v === 1 || v === true);
    if (!ok) return `upstream success!=1: ${JSON.stringify(obj).slice(0, 160)}`;
  }
  return null;
}

/** 从未知响应中提取 { rows, columnmeta }，兼容裸回 / { data } 包裹 */
export function extractRowsPayload(res: unknown): {
  rows?: unknown[];
  columnmeta?: TransactionDayColumnMeta;
} {
  if (!res || typeof res !== "object") return {};
  const obj = res as Record<string, unknown>;
  const data = obj.data as Record<string, unknown> | undefined;
  const source =
    data && typeof data === "object" ? (data as Record<string, unknown>) : obj;
  const rows = source.rows;
  const meta =
    (source.columnmeta as TransactionDayColumnMeta | undefined) ??
    (obj.columnmeta as TransactionDayColumnMeta | undefined);
  return {
    rows: Array.isArray(rows) ? (rows as unknown[]) : undefined,
    columnmeta:
      meta && typeof meta === "object"
        ? (meta as TransactionDayColumnMeta)
        : undefined,
  };
}

/** 对象行 → 交易日判定（兼容 IsTradingDay / tradingdateflag 等大小写变体） */
export function judgeObjectRow(row: Record<string, unknown>): boolean | null {
  const candidates = [
    row.IsTradingDay,
    row.isTradingDay,
    row.IsTransactionDay,
    row.TransactionDayJudge,
    row.tradingDay,
    row.tradingdateflag,
    row.tradingDateFlag,
    row.flag,
    row.isTradeDay,
  ];
  for (const v of candidates) {
    const judged = coerceTradingFlag(v);
    if (judged !== null) return judged;
  }
  return null;
}

/**
 * 完整响应 → 交易日判定（取首个可判定行）。
 * 先走数组行路径（含 columnmeta 定位），再走对象行路径；都无法判定返回 null，由调用方按旧规则兜底。
 */
export function judgeTransactionDayResponse(res: unknown): boolean | null {
  const { rows, columnmeta } = extractRowsPayload(res);
  if (!rows || rows.length === 0) return null;
  if (rows.some((r) => Array.isArray(r))) {
    const judged = judgeArrayRows(rows, columnmeta);
    if (judged !== null) return judged;
  }
  for (const row of rows) {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const judged = judgeObjectRow(row as Record<string, unknown>);
      if (judged !== null) return judged;
    }
  }
  return null;
}
