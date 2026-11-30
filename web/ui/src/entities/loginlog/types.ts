// 登录日志域线形类型：对标源 `login-logs.ts` LoginLogEntry（表格只用时间/IP/结果三列）。
import { field } from "../../api/types";

export interface LoginLogEntry {
  loginTimeMs: number;
  loginIp: string;
  loginStatus: number;
  raw: unknown;
}

export function normalizeLoginLog(row: unknown): LoginLogEntry {
  const o = (row ?? {}) as Record<string, unknown>;
  return {
    loginTimeMs: field<number>(o, "loginTimeMs", "login_time_ms") ?? 0,
    loginIp: field<string>(o, "loginIp", "login_ip") ?? "",
    loginStatus: field<number>(o, "loginStatus", "login_status") ?? 0,
    raw: row,
  };
}

export function formatLoginTime(ms: number): string {
  if (!ms) return "--";
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
