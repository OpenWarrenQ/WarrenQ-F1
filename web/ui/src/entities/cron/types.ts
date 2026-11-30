// 定时任务实体类型：后端唯一定义见 web/server/src/cron/types.rs，本文件为前端镜像。
// 整条线 camelCase，读字段统一走 field()（见 api/types.ts），不手写蛇形。

export type MonitorMode = "regular" | "monitor";

export interface ActiveHours {
  start: string;
  end: string;
  timezone?: string;
}

export type CronSchedule =
  | {
      kind: "at";
      at: string;
      mode?: MonitorMode;
      tradingDayOnly?: boolean;
      activeHours?: ActiveHours;
    }
  | {
      kind: "every";
      everyMs: number;
      anchorMs?: number;
      weekdays?: number[];
      mode?: MonitorMode;
      tradingDayOnly?: boolean;
      activeHours?: ActiveHours;
    }
  | {
      kind: "cron";
      expr: string;
      tz?: string;
      staggerMs?: number;
      mode?: MonitorMode;
      tradingDayOnly?: boolean;
      activeHours?: ActiveHours;
    };

export type SessionTarget = "main" | "isolated" | "current" | `session:${string}`;
export type WakeMode = "now" | "nextHeartbeat";
export type CronPayload =
  | { kind: "systemEvent"; text: string }
  | {
      kind: "agentTurn";
      message: string;
      model?: string;
      thinking?: string;
      timeoutSeconds?: number;
      toolsAllow?: string[];
      lightContext?: boolean;
    };
export type DeliveryMode = "none" | "announce" | "webhook";

export interface DeliveryTarget {
  channel: string;
  to?: string;
  accountId?: string;
}

export interface Delivery {
  mode?: DeliveryMode;
  channel?: string;
  to?: string;
  threadId?: string;
  accountId?: string;
  targets?: DeliveryTarget[];
}

export type RunStatus = "ok" | "error" | "skipped";

export interface JobState {
  sessionId?: string;
  nextRunAtMs?: number;
  runningAtMs?: number;
  lastRunAtMs?: number;
  lastRunStatus?: RunStatus;
  lastError?: string;
  lastDurationMs?: number;
  consecutiveErrors?: number;
  lastDeliveryStatus?: string;
  lastDeliveryError?: string;
  lastDelivered?: boolean;
}

export interface CronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  deleteAfterRun?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  schedule: CronSchedule;
  sessionTarget?: SessionTarget;
  wakeMode?: WakeMode;
  payload: CronPayload;
  delivery?: Delivery;
  failureAlert?: { after?: number; to?: string; cooldownMs?: number };
  validFrom?: string;
  validTo?: string;
  cwd?: string;
  state?: JobState;
}

export type CreateCronJob = Omit<CronJob, "id" | "createdAtMs" | "updatedAtMs" | "state"> & {
  enabled?: boolean;
};

export type UpdateCronJob = Partial<
  Pick<
    CronJob,
    | "name"
    | "description"
    | "enabled"
    | "deleteAfterRun"
    | "schedule"
    | "sessionTarget"
    | "wakeMode"
    | "payload"
    | "delivery"
    | "failureAlert"
    | "validFrom"
    | "cwd"
  >
> & { validTo?: string | null };

export interface RunLogEntry {
  jobId: string;
  jobName: string;
  runAtMs: number;
  runId?: string;
  trigger?: "scheduled" | "test" | "manual";
  monitorStatus?: "hit" | "miss" | "unknown";
  status: RunStatus;
  summary?: string;
  error?: string;
  durationMs?: number;
  delivered?: boolean;
  deliveryStatus?: string;
  deliveryError?: string;
  outputText?: string;
  sessionId?: string;
}

export interface CronRunArtifact {
  id: string;
  name: string;
}

export interface CronRunWithArtifacts extends RunLogEntry {
  artifacts: CronRunArtifact[];
}

export interface CronStatusSnapshot {
  jobs: number;
  enabled: number;
  running: string[];
  nextRunAtMs?: number;
}

/**
 * 五态业务状态（派生，单一数据源：enabled + 真实运行态 + 下次触发 + 单次已完成）。
 *
 * 与旧四态的区别：把「调度已启用」(`enabled`) 和「此刻真在跑」(`executing`) 拆开。
 * 历史 bug：只要 `enabled=true` 就渲染「运行中」，用户新建任务后看到「运行中」
 * 但实际没有任何执行（`runningAtMs` 为 null），因此被判定为功能坏了。
 */
export type CronJobStatus = "executing" | "enabled" | "paused" | "completed" | "invalid";

/** 单次任务已跑完：`at` 且有上次执行、无下次触发（跑完保留在列表）。 */
export function isCronJobCompleted(job: CronJob): boolean {
  return job.schedule.kind === "at" && job.state?.lastRunAtMs != null && job.state?.nextRunAtMs == null;
}

/**
 * 派生业务状态（全站唯一口径：卡片徽标 / 详情抽屉 / 筛选 / 首页面板都走这里）。
 *
 * 优先级：completed > executing > paused > invalid > enabled。
 * - `executing`：`/api/cron/status.running` 里有它，或后端 `runningAtMs` 有值（真在跑）；
 * - `paused`：`enabled=false`（用户手动停用）；
 * - `invalid`：启用但算不出下次触发（过期单次 / validTo 过期 / 连续失败 ≥3）；
 * - `enabled`：启用且有下次触发 —— 这才是「调度中/待触发」。
 */
export function deriveJobStatus(
  job: CronJob,
  runningIds: string[] = [],
  nowMs: number = Date.now(),
): CronJobStatus {
  if (isCronJobCompleted(job)) return "completed";
  if (runningIds.includes(job.id) || job.state?.runningAtMs != null) return "executing";
  if (!job.enabled) return "paused";
  if (isCronJobInvalid(job, nowMs) || job.state?.nextRunAtMs == null) return "invalid";
  return "enabled";
}

/** 状态 → 文案（卡片/抽屉共用，避免两处各写一套而漂移）。 */
export const CRON_STATUS_LABEL: Record<CronJobStatus, string> = {
  executing: "执行中",
  enabled: "已启用",
  paused: "已暂停",
  completed: "已完成",
  invalid: "已失效",
};

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** 人类可读的调度摘要（对标源 cron-page schedule-label 语义）。 */
export function scheduleLabel(s: CronSchedule): string {
  if (s.kind === "at") return `单次 · ${s.at}`;
  if (s.kind === "every") {
    const mins = Math.round(s.everyMs / 60000);
    const base = mins >= 60 ? `每 ${trimNum(mins / 60)} 小时` : `每 ${mins} 分钟`;
    const wd =
      s.weekdays && s.weekdays.length > 0 && s.weekdays.length < 7
        ? `（${s.weekdays.map((d) => WEEKDAYS[d % 7]).join("、")}）`
        : "";
    return `${base}${wd}`;
  }
  return `cron · ${s.expr}`;
}

function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** 倒计时文案：毫秒差 → “3分12秒后” / “已过期”。 */
export function countdownText(nextRunAtMs: number | undefined, now: number): string {
  if (nextRunAtMs == null) return "未排期";
  const diff = nextRunAtMs - now;
  if (diff <= 0) return "即将触发";
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s} 秒后`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分${s % 60 > 0 ? `${s % 60} 秒` : ""}后`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时${m % 60 > 0 ? `${m % 60} 分` : ""}后`;
  const d = Math.floor(h / 24);
  return `${d} 天${h % 24 > 0 ? `${h % 24} 小时` : ""}后`;
}

export function formatTime(ms: number | undefined): string {
  if (ms == null) return "—";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 相对时间（对标源 formatRelativeTimestamp）：刚刚 / N 分钟前 / N 小时前 / N 天前 / 未来倒计时。 */
export function formatRelative(ms: number | undefined, now: number = Date.now()): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const diff = now - ms;
  if (diff < 0) return countdownText(ms, now);
  const s = Math.floor(diff / 1000);
  if (s < 60) return "刚刚";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  return formatTime(ms);
}

const CARD_WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** cron dow 段（0=周日..6=周六，7=周日）→ 1=周一..7=周日升序数组。 */
function parseCronDow(expr: string): number[] {
  const dowStr = expr.split(/\s+/)[4] ?? "*";
  if (dowStr === "*") return [1, 2, 3, 4, 5, 6, 7];
  const out = new Set<number>();
  for (const token of dowStr.split(",")) {
    if (token.includes("-")) {
      const [a, b] = token.split("-").map((x) => parseInt(x, 10));
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const lo = Math.min(a === 0 ? 7 : a, b === 0 ? 7 : b);
      const hi = Math.max(a === 0 ? 7 : a, b === 0 ? 7 : b);
      for (let i = lo; i <= hi; i++) if (i >= 1 && i <= 7) out.add(i);
    } else {
      const n = parseInt(token, 10);
      if (Number.isFinite(n)) out.add(n === 0 ? 7 : n);
    }
  }
  return [...out].sort((x, y) => x - y);
}

function weeklyLabel(days: number[]): string {
  if (days.length === 0) return "";
  if (days.length === 7) return "一至日";
  if (days.length === 1) return CARD_WEEKDAYS[days[0]! - 1] ?? "";
  let consecutive = true;
  for (let i = 1; i < days.length; i++) {
    if (days[i] !== days[i - 1]! + 1) {
      consecutive = false;
      break;
    }
  }
  if (consecutive) return `${CARD_WEEKDAYS[days[0]! - 1]}至${CARD_WEEKDAYS[days[days.length - 1]! - 1]}`;
  return days.map((d) => CARD_WEEKDAYS[d - 1] ?? "").join("、");
}

/** cron 反解通俗标签（仅标准模板；`0 * * * *`→每小时整点，`m h * * *`→每天…，`m h * * dow`→每周…，`m h dom * *`→每月…）。 */
function reverseCronLabel(expr: string): string | null {
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return null;
  const [mi, hh, dom, mon, dow] = parts as [string, string, string, string, string];
  if (/[LW#]/.test(expr) || /\*\//.test(expr)) return null;
  const time = `${hh.padStart(2, "0")}:${mi.padStart(2, "0")}`;
  if (mi === "0" && hh === "*" && dom === "*" && mon === "*" && dow === "*") return "每小时整点";
  if (mi === "*" || hh === "*" || /\D/.test(mi) || /\D/.test(hh)) return null;
  if (dom === "*" && mon === "*" && dow !== "*") return `每周${weeklyLabel(parseCronDow(expr))} ${time}`;
  if (dom !== "*" && mon === "*" && dow === "*") {
    if (dom.includes("-")) return null;
    const days = dom.split(",").map((d) => parseInt(d, 10)).filter((n) => n >= 1 && n <= 31);
    if (days.length === 0) return null;
    return `每月 ${days.map((d) => `${d} 日`).join("、")} ${time}`;
  }
  if (dom === "*" && mon === "*" && dow === "*") return `每天 ${time}`;
  return null;
}

/** 卡片左下频率文案（对标源 formatCardScheduleLabel：monitor→监控；regular 按类型反解）。 */
export function cardScheduleLabel(job: CronJob): string {
  const s = job.schedule;
  if (s.mode === "monitor") return "监控";
  if (s.mode !== "regular" && s.kind === "cron" && s.expr === "* * * * *") return "监控";
  let label: string;
  if (s.kind === "at") {
    label = formatTime(parseAtMs(s.at));
  } else if (s.kind === "every") {
    const hours = Math.max(1, Math.round(s.everyMs / 3600000));
    const wd = s.weekdays;
    if (!wd || wd.length === 0 || wd.length === 7) label = `每天 每隔${hours}小时`;
    else {
      const norm = [...new Set(wd.map((d) => (d === 0 ? 7 : d)))].sort((a, b) => a - b);
      label = `每${weeklyLabel(norm)} 每隔${hours}小时`;
    }
  } else {
    label = reverseCronLabel(s.expr) ?? "灵活时间";
  }
  if (s.tradingDayOnly === true && s.kind !== "at") label = `${label}（仅交易日）`;
  return label;
}

function parseAtMs(raw: string): number | undefined {
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

/** 失效判定镜像（对标源 isCronJobInvalid：validTo 过期 / 连续失败≥3；单次跑完属已完成，不算失效）。 */
export function isCronJobInvalid(job: CronJob, nowMs: number = Date.now()): boolean {
  if (job.validTo) {
    const start = Date.parse(`${job.validTo}T00:00:00`);
    if (Number.isFinite(start) && nowMs > start + 86400000 - 1) return true;
  }
  if ((job.state?.consecutiveErrors ?? 0) >= 3) return true;
  return false;
}

/**
 * 卡片右下角状态/倒计时（对标源 formatCardStatusText）。
 *
 * 与徽标共用 [`deriveJobStatus`]，不再各写一套判断：
 * 已完成 > 执行中 > 已暂停 > 失效 > 监控中 > 倒计时。
 */
export function cardStatusText(
  job: CronJob,
  now: number = Date.now(),
  runningIds: string[] = [],
): string {
  const status = deriveJobStatus(job, runningIds, now);
  if (status === "completed") return "已完成";
  if (status === "executing") return "执行中";
  if (status === "paused") return "已暂停";
  if (status === "invalid") return "--";
  if (job.schedule.mode === "monitor") return "监控中";
  if (job.schedule.mode !== "regular" && job.schedule.kind === "cron" && job.schedule.expr === "* * * * *")
    return "监控中";
  const next = job.state?.nextRunAtMs;
  if (next == null) return "--";
  const diff = next - now;
  if (diff < 60000) return "即将开始";
  if (diff < 3600000) return `${Math.round(diff / 60000)} 分钟后开始`;
  if (diff < 86400000) return `${Math.round(diff / 3600000)} 小时后开始`;
  return `${Math.round(diff / 86400000)} 天后开始`;
}
