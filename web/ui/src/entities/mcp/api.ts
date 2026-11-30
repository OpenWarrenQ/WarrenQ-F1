// MCP 域：统一IO `requestJson` 同源 `/api/mcp/*`（token自动注入 + 401劫持）。
// 信封 `{ok,data,error}` + configPath（源 `mcp-http.ts` 口径）；鉴权走 server auth（默认放行）。
import { requestJson } from "../../shared/lib/io";
import { normalizeMcpServer, type McpServer } from "./types";

const MCP_API_BASE = "/api/mcp/servers";

async function mcpApi<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const envelope = await requestJson<{ ok?: boolean; data?: unknown; error?: string }>(
    method,
    `${MCP_API_BASE}${path}`,
    body,
  );
  if (!envelope.ok) throw new Error(envelope.error || "请求失败");
  return envelope.data as T;
}

/** 列表（含 configPath，源 `fetchMCPData` 口径）。 */
export async function fetchMcpServers(): Promise<{ servers: McpServer[]; configPath?: string }> {
  const data = await mcpApi<{ servers?: unknown[]; configPath?: string }>("", "GET");
  return { servers: (data.servers ?? []).map(normalizeMcpServer), configPath: data.configPath };
}

/** 上游真状态直查（`GET /api/mcp/upstream-status`，失败抛错由调用方降级）。 */
export async function fetchMcpUpstreamStatus(): Promise<{ name: string; runtimeStatus?: string; toolCount: number }[]> {
  const json = await requestJson<{ ok?: boolean; data?: { servers?: unknown[] }; error?: string }>(
    "GET",
    "/api/mcp/upstream-status",
  );
  if (!json.ok) throw new Error(json.error || "upstream status failed");
  const rows = ((json.data?.servers ?? []) as Record<string, unknown>[]);
  return rows.map((r) => ({
    name: String(r.name ?? ""),
    runtimeStatus: (r.runtimeStatus ?? r["runtimeStatus"]) as string | undefined,
    toolCount: Number(r.toolCount ?? 0),
  }));
}

/** 真刷新（`POST /api/mcp/refresh` 调上游 `config/mcpServer/reload`，无需重启）。 */
export async function postMcpRefresh(): Promise<{ refreshed: boolean; note?: string }> {
  const json = await requestJson<{ ok?: boolean; data?: { refreshed?: boolean; note?: string }; error?: string }>(
    "POST",
    "/api/mcp/refresh",
  );
  if (!json.ok) throw new Error(json.error || "refresh failed");
  return { refreshed: Boolean(json.data?.refreshed), note: json.data?.note };
}

export interface McpServerDetail {
  name: string;
  type?: string;
  url?: string;
  command?: string;
  headers?: Record<string, string>;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
}

/** 单个详情（源 `openEditModal` 口径）。 */
export function fetchMcpServer(name: string): Promise<McpServerDetail & { name: string }> {
  return mcpApi<McpServerDetail & { name: string }>(`/${encodeURIComponent(name)}`, "GET");
}

/** 新增（源批量逐个 POST 口径，调用方循环）。返回含写穿信息（兼容老前端只读 name）。 */
export function createMcpServer(body: Record<string, unknown>): Promise<{ name: string; synced?: boolean; tomlPath?: string; upstreamReload?: string }> {
  return mcpApi<{ name: string; synced?: boolean; tomlPath?: string; upstreamReload?: string }>("", "POST", body);
}

/** 更新（含启停，源 `toggleServiceEnabled/handleEditSave` 口径）。 */
export function updateMcpServer(name: string, body: Record<string, unknown>): Promise<{ name: string; synced?: boolean; tomlPath?: string; upstreamReload?: string }> {
  return mcpApi<{ name: string; synced?: boolean; tomlPath?: string; upstreamReload?: string }>(
    `/${encodeURIComponent(name)}`,
    "PUT",
    body,
  );
}

/** 删除（源 `handleDeleteConfirm` 口径）。 */
export function deleteMcpServer(name: string): Promise<{ success: boolean; synced?: boolean; tomlPath?: string; upstreamReload?: string }> {
  return mcpApi<{ success: boolean; synced?: boolean; tomlPath?: string; upstreamReload?: string }>(
    `/${encodeURIComponent(name)}`,
    "DELETE",
  );
}

/** JSON 必须为对象（源 `validateJson` 口径）。 */
export function parseMcpJson(jsonStr: string): { valid: boolean; error?: string; data?: Record<string, unknown> } {
  try {
    const data = JSON.parse(jsonStr) as unknown;
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { valid: false, error: "JSON 内容必须是一个对象（不能是数字、字符串或数组）" };
    }
    return { valid: true, data: data as Record<string, unknown> };
  } catch {
    return { valid: false, error: "JSON 格式不正确，请检查语法" };
  }
}

/** 字段级校验（源 `validateServerFields` 口径原样）。 */
export function validateMcpServerFields(data: Record<string, unknown>, existing?: McpServer): string | null {
  const type = data.type as unknown;
  const url = data.url as unknown;
  const enabled = (data as { enabled?: unknown }).enabled;
  if (!type || !["http", "streamable_http", "sse", "stdio"].includes(String(type))) {
    return "type 字段必须存在，且值为 http、streamable_http、sse 或 stdio";
  }
  if (!url) {
    return "url 字段必须存在";
  }
  if (typeof enabled !== "boolean") {
    return "enabled 字段必须存在，且值为布尔值";
  }
  const effectiveType = String(type) || existing?.type;
  if (effectiveType === "http" || effectiveType === "streamable_http" || effectiveType === "sse") {
    const u = (data.url as string | undefined) ?? existing?.url;
    if (!u || (typeof u === "string" && u.trim() === "")) {
      return "http/streamable_http/sse 类型的服务必须提供 url 字段";
    }
  }
  if (effectiveType === "stdio") {
    const c = (data.command as string | undefined) ?? existing?.command;
    if (!c || (typeof c === "string" && c.trim() === "")) {
      return "stdio 类型的服务必须提供 command 字段";
    }
  }
  return null;
}
