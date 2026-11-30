// MCP 域线形类型：对标源 `mcp-config.ts` MCPServer（不放 JSX）。
import { field } from "../../api/types";

export type McpServerType = "http" | "streamable_http" | "sse" | "stdio";
export type McpServerStatus = "connected" | "disconnected" | "connecting" | "error" | "disabled";

export interface McpServer {
  name: string;
  type: string;
  url?: string;
  command?: string;
  enabled: boolean;
  toolCount: number;
  status?: McpServerStatus;
  raw: unknown;
}

export function normalizeMcpServer(row: unknown): McpServer {
  const o = (row ?? {}) as Record<string, unknown>;
  return {
    name: String(field<string | number>(o, "name") ?? ""),
    type: String(field<string>(o, "type") ?? ""),
    url: field<string>(o, "url"),
    command: field<string>(o, "command"),
    enabled: field<boolean>(o, "enabled") ?? true,
    toolCount: field<number>(o, "toolCount", "tool_count") ?? 0,
    status: field<McpServerStatus>(o, "status"),
    raw: row,
  };
}

/** 头像首字（源 `getServiceAvatar` 口径）。 */
export function mcpAvatar(name: string): string {
  return name.charAt(0);
}

/** 头像颜色（源 `getAvatarColor` 口径：hash 取 orange/blue/green/purple）。 */
export function mcpAvatarColor(name: string): "orange" | "blue" | "green" | "purple" {
  const colors = ["orange", "blue", "green", "purple"] as const;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  return colors[Math.abs(hash) % colors.length];
}

/** 状态展示（源卡片口径：disabled→已禁用，否则 connected→已链接，其余→已断开）。 */
export function mcpStatusView(s: McpServer): { key: "disabled" | "connected" | "disconnected"; text: string } {
  if (!s.enabled) return { key: "disabled", text: "已禁用" };
  if (s.status === "connected") return { key: "connected", text: "已链接" };
  return { key: "disconnected", text: "已断开" };
}

export const MCP_JSON_TEMPLATE = `{
  "mcpServers": {
    "example-server": {
      "type": "streamable_http",
      "url": "https://example.com/mcp"
    }
  }
}`;
