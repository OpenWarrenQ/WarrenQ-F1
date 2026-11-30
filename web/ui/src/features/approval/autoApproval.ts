// “自动审批”预设的预检过滤器：只有高危操作才弹窗，非高危由前端直接放行。
// 仅在 `preferredPreset === "auto"` 时由 `HomeLayout.onServerRequest` 调用，
// 其余档位（`standard`）原样走 `pushApproval`，本文件不介入。
import { field } from "../../api/types";

/** 可被自动放行的审批方法（需要用户输入的一律不可自动）。 */
export function isAutoApprovableMethod(method: string): boolean {
  if (!method) return false;
  if (method.includes("requestApproval")) return true;
  return method === "applyPatchApproval" || method === "execCommandApproval";
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function pushParts(out: string[], v: unknown): void {
  if (v == null) return;
  if (typeof v === "string") {
    if (v.trim()) out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const e of v) pushParts(out, e);
    return;
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // ParsedCommand / CommandAction 等常见形态：优先 command 字段。
    if (typeof o.command === "string" && o.command.trim()) out.push(o.command);
    else if (Array.isArray(o.command)) pushParts(out, o.command);
    if (typeof o.name === "string" && typeof o.path === "string") out.push(`${o.name} ${o.path}`);
    if (typeof o.query === "string" && o.query.trim()) out.push(o.query);
  }
}

/** 从审批 params 里拼出待匹配的命令文本（含 camel/snake 双写兼容）。 */
function commandTextOf(params: unknown): string {
  const p = (params ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  pushParts(out, field(p, "command"));
  pushParts(out, field(p, "parsedCmd", "parsed_cmd"));
  pushParts(out, field(p, "commandActions", "command_actions"));
  return out.join("\n");
}

function commandCwdOf(params: unknown): string | null {
  const p = (params ?? {}) as Record<string, unknown>;
  return asString(field(p, "cwd")) ?? null;
}

function grantRootOf(params: unknown): string | null {
  const p = (params ?? {}) as Record<string, unknown>;
  return asString(field(p, "grantRoot", "grant_root")) ?? null;
}

/** 审批携带的文件列表；null = 本次审批没带文件信息（未知，调用方按高危处理）。 */
function fileListOf(params: unknown): { path: string; kind: string | null }[] | null {
  const p = (params ?? {}) as Record<string, unknown>;
  const raw = field<unknown>(p, "fileChanges", "file_changes");
  if (raw == null) return null;
  if (Array.isArray(raw)) {
    const list: { path: string; kind: string | null }[] = [];
    for (const e of raw) {
      if (typeof e === "string" && e) list.push({ path: e, kind: null });
      else if (e && typeof e === "object") {
        const o = e as Record<string, unknown>;
        const path = asString(o.path ?? o.file ?? o.name);
        if (path) list.push({ path, kind: asString(o.type ?? o.kind) });
      }
    }
    return list;
  }
  if (typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>).map(([path, v]) => {
      let kind: string | null = null;
      if (v && typeof v === "object") kind = asString((v as Record<string, unknown>).type ?? (v as Record<string, unknown>).kind);
      return { path, kind };
    });
  }
  return null;
}

function normalizePosix(p: string): string {
  const s = p.replace(/\\/g, "/").trim();
  const absolute = s.startsWith("/") || /^[a-zA-Z]:\//.test(s) || s.startsWith("~");
  const parts = s.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }
  const joined = stack.join("/");
  if (/^[a-zA-Z]:\//.test(s)) return `${s.slice(0, 2)}/${joined.slice(joined.indexOf("/") + 1)}`.replace(/\/+/g, "/");
  if (s.startsWith("/")) return `/${joined}`;
  if (s.startsWith("~")) return `~/${joined}`.replace(/\/+$/, "");
  void absolute;
  return joined;
}

function isInside(target: string, root: string): boolean {
  const t = normalizePosix(target).toLowerCase().replace(/\/+$/, "");
  const r = normalizePosix(root).toLowerCase().replace(/\/+$/, "");
  if (!t || !r) return false;
  if (t === r) return true;
  // 相对路径视为工作区内（相对 cwd 执行）。
  if (!/^[a-z]:\//.test(t) && !t.startsWith("/") && !t.startsWith("~")) return true;
  if (t.startsWith("~") && !r.startsWith("~")) return false;
  return t.startsWith(r.endsWith("/") ? r : `${r}/`);
}

const SENSITIVE_RES: RegExp[] = [
  /(^|\/)\.env(\..*)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /(^|\/)id_rsa/i,
  /(^|\/)id_ed25519/i,
  /(^|\/)\.aws\/credentials/i,
  /(^|\/)secrets?\.json$/i,
  /\.p(12|fx)$/i,
  /(^|\/)\.git\//i,
];

function isSensitivePath(path: string): boolean {
  const n = path.replace(/\\/g, "/");
  return SENSITIVE_RES.some((re) => re.test(n));
}

/** 仅单个正则就能判定的高危命令（大小写不敏感；fork 炸弹大小写敏感但同样命中）。 */
const HIGH_RISK_COMMAND_RES: RegExp[] = [
  /:\(\)\s*\{\s*:\|\:&\s*\}/,
  /\bmkfs(\b|\.)/i,
  /\bdd\b[^;|&]*\bof\s*=/i,
  /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\bchmod\b[^;|&]*\b777\b[^;|&]*\s\/(\s|$|;)/i,
  /\bchown\b[^;|&]*\s\/(\s|$|;)/i,
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bbcdedit\b/i,
  /\breg\s+(delete|add).*hklm/i,
  /\btakeown\b/i,
  /\bicacls\s+.*\/grant/i,
  /\b(sudo|doas|runas)\b/i,
  /(^|[\s;&|])su(\s+-(?=\s|$)|\s+root\b|\s*$)/i,
  /(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|pwsh|powershell)/i,
  /\b(invoke-expression|iex)\b.*\bhttps?:/i,
  /\bremove-item\b[^;|&]*-recurse[^;|&]*\s([a-z]:[\\/]|\/|\~)/i,
];

/** `rm -rf` 类：只有目标指向根/~//通配/系统盘才算高危，工作区内相对目录放行。 */
function isDestructiveRm(text: string): boolean {
  if (!/\brm\b/i.test(text)) return false;
  const segs = text.split(/[;&|]\s*|\n+/);
  for (const seg of segs) {
    if (!/\brm\b/i.test(seg)) continue;
    const hasR = /(^|\s)-[a-z]*r/i.test(seg) || /--recursive/i.test(seg) || /\brmdir\b/i.test(seg);
    const hasF = /(^|\s)-[a-z]*f/i.test(seg) || /--force/i.test(seg) || /\brmdir\b/i.test(seg);
    if (!hasR || !hasF) continue;
    if (
      /(^|\s)\/(\s|$|;)/.test(seg) ||
      /\/\*/.test(seg) ||
      /(^|\s)~(\s|$|\/)/.test(seg) ||
      /\$home/i.test(seg) ||
      /\$userprofile/i.test(seg) ||
      /%system/i.test(seg) ||
      /[a-z]:[\\/]\s*(;|$)/i.test(seg) ||
      /c:\\windows/i.test(seg)
    ) {
      return true;
    }
  }
  return false;
}

/** `del /s` 类：仅绝对路径的递归删除算高危，工作区内相对删除放行。 */
function isDestructiveDel(text: string): boolean {
  if (!/\bdel\b/i.test(text)) return false;
  const segs = text.split(/[;&|]\s*|\n+/);
  for (const seg of segs) {
    if (!/\bdel\b/i.test(seg) || !/\/s/i.test(seg)) continue;
    if (/[a-z]:\\/i.test(seg) || /(^|\s)\/(\s|$)/.test(seg) || /(^|\s)~/.test(seg)) return true;
  }
  return false;
}

function isHighRiskCommandText(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (HIGH_RISK_COMMAND_RES.some((re) => re.test(t))) return true;
  if (isDestructiveRm(t)) return true;
  if (isDestructiveDel(t)) return true;
  return false;
}

/**
 * 高危判定：true=必须弹窗，false=可自动放行。
 * 未知一律按高危处理（宁可打扰，不可误放）。
 */
export function isHighRiskApproval(method: string, params: unknown, workspaceCwd?: string | null): boolean {
  if (!isAutoApprovableMethod(method)) return true;
  // 权限/网络类默认高危，永不自动放行（响应形态也与命令/文件不同，无法统一构造）。
  if (method.includes("permissions")) return true;
  const p = (params ?? {}) as Record<string, unknown>;

  if (method.includes("commandExecution") || method === "execCommandApproval") {
    // 带网络上下文的命令按网络审批同等处理：弹窗。
    if (field(p, "networkApprovalContext", "network_approval_context") != null) return true;
    const amendments = field<unknown[]>(p, "proposedNetworkPolicyAmendments", "proposed_network_policy_amendments");
    if (Array.isArray(amendments) && amendments.length > 0) return true;
    const cwd = commandCwdOf(params);
    if (workspaceCwd && cwd && !isInside(cwd, workspaceCwd)) return true;
    return isHighRiskCommandText(commandTextOf(params));
  }

  if (method.includes("fileChange") || method === "applyPatchApproval") {
    const grantRoot = grantRootOf(params);
    if (grantRoot && workspaceCwd && !isInside(grantRoot, workspaceCwd)) return true;
    const files = fileListOf(params);
    // 新版 fileChange 不带文件清单：无法判断 = 高危，弹窗。
    if (files == null) return true;
    for (const f of files) {
      if (f.kind === "delete") return true;
      if (isSensitivePath(f.path)) return true;
      if (workspaceCwd && !isInside(f.path, workspaceCwd)) return true;
      // 无 workspaceCwd 时只拦删除与敏感文件，其余放行（调用方应尽量传入 cwd）。
    }
    return false;
  }

  return true;
}

type ApprovalDecision = string | Record<string, unknown>;

/**
 * 构造自动放行的响应体（`{id,result}` 中的 result 部分）。
 * 优先选用无记忆的 `accept`，避免 amendment 对象扩大授权。
 * 权限类与不可识别的方法返回 null，调用方须回落弹窗。
 */
export function buildAutoApproveResult(method: string, params: unknown): unknown | null {
  if (method === "applyPatchApproval" || method === "execCommandApproval") return { decision: "approved" };
  if (!isAutoApprovableMethod(method) || method.includes("permissions")) return null;
  const p = (params ?? {}) as Record<string, unknown>;
  const raw = field<unknown>(p, "availableDecisions", "available_decisions");
  if (Array.isArray(raw) && raw.length > 0) {
    const list = raw as ApprovalDecision[];
    if (list.includes("accept")) return { decision: "accept" };
    const acceptLike = list.find((d) => typeof d === "string" && d.startsWith("accept"));
    if (acceptLike !== undefined) return { decision: acceptLike };
    const firstString = list.find((d) => typeof d === "string");
    if (firstString !== undefined) return { decision: firstString };
    // 全是 amendment 对象时才回退首个（无字符串可选的极少数服务端）。
    return { decision: list[0] };
  }
  return { decision: "accept" };
}
