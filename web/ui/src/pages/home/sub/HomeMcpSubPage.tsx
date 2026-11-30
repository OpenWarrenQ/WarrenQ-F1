// home 子页：MCP（thin wrapper，统一加 home-view-embed 壳）。
import { McpPanel } from "../../mcp/McpPanel";

export function HomeMcpSubPage() {
  return (
    <div className="home-view-embed">
      <McpPanel />
    </div>
  );
}
