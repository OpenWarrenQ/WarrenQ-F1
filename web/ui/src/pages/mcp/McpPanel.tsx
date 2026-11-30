import { useEffect, useState } from "react";
import { fetchMcp } from "../../api/xiaoq";
import type { McpServerItem } from "../../api/types";

export function McpPanel() {
  const [items, setItems] = useState<McpServerItem[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    void fetchMcp().then((r) => {
      // 内置 cron 隐藏（直连上游，模型侧仍可用）。
      setItems(r.items.filter((s) => s.name !== "cron"));
      setLive(r.live);
    });
  }, []);

  return (
    <div className="panel">
      <h3>MCP 配置列表 {!live && <span className="badge">mock</span>}</h3>
      <div className="muted">mcpServerStatus/list（MVP 只读）</div>
      {items.length === 0 && <div className="muted">无 MCP 服务</div>}
      {items.map((s) => (
        <div key={s.name} className="card">
          <b>{s.name}</b>
          <div className="muted">{s.runtime_status ?? "unknown"}</div>
        </div>
      ))}
    </div>
  );
}
