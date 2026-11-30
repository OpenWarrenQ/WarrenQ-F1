// 右侧对话定位目录：对标源 `ui/src/ui/views/chat-standalone/query-index.ts`
//（`collectUserQueries` + `renderQueryIndex`）的 React 重写。
// 只迁移三样：数据层（用户提问抽取口径）、样式（`query-index.css` 原样）、
// 行为语义（≥2 条才显 / hover 展文本 / 点击跳转 / 滚动中线高亮由 `useQueryIndexSync` 驱动）。
// 展示层 React 重写，类名/DOM 与源一致以复用样式；不引 lit。
import { useEffect, useRef } from "react";
import type { ChatMsg } from "../../api/items";
import { parseComposerSegments } from "../../shared/lib/composerTags";
import "./query-index.css";

export interface QueryIndexEntry {
  key: string;
  text: string;
}

/** 源 `stripAbortHintPrefix` 原样：上一轮被中止时拼在下一条 user 消息前的系统前缀只给模型看。 */
const ABORT_HINT_PREFIX =
  "Note: The previous agent run was aborted by the user. Resume carefully or ask for clarification.";

/** 源 `stripSubagentContextPrefix` 原样：子代理首条 `[Subagent Context]...[Subagent Task]: <task>` 只留任务。 */
const SUBAGENT_CONTEXT_PREFIX = "[Subagent Context]";
const SUBAGENT_TASK_MARKER = "[Subagent Task]:";

/** 源 `stripCronInjectedInstructions` 子集：定时任务注入的行首标记与尾部契约块不进目录。 */
const CRON_LABEL_PREFIX_RE = /^\[定时任务:[^\]]*\][ \t]*/;
const CRON_INJECTED_TAIL_RE = /\n*【(?:输出|投递)格式要求】[\s\S]*$/;

function stripForIndex(text: string): string {
  let out = text ?? "";
  if (out.startsWith(ABORT_HINT_PREFIX)) {
    out = out.slice(ABORT_HINT_PREFIX.length).replace(/^[\s\u3000]+/, "");
  }
  if (out.startsWith(SUBAGENT_CONTEXT_PREFIX)) {
    const markerIndex = out.indexOf(SUBAGENT_TASK_MARKER);
    if (markerIndex >= 0) {
      out = out.slice(markerIndex + SUBAGENT_TASK_MARKER.length).replace(/^[\s\u3000]+/, "");
    }
  }
  out = out.replace(CRON_INJECTED_TAIL_RE, "").replace(CRON_LABEL_PREFIX_RE, "");
  return out;
}

/** 源 `extractUserMessageDisplayText` 的目标等价：结构化标签取块名，纯文本直拼。 */
export function getQueryDisplayText(raw: string): string {
  const stripped = stripForIndex(raw ?? "");
  if (!stripped) return "";
  try {
    const display = parseComposerSegments(stripped)
      .map((seg) => {
        switch (seg.type) {
          case "text":
            return seg.text;
          case "skill":
          case "expert":
            return seg.name;
          case "file":
            return seg.name || seg.path;
          default:
            return "";
        }
      })
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (display) return display;
  } catch {
    // 解析失败回退纯文本，避免目录空条。
  }
  return stripped.replace(/\s+/g, " ").trim().slice(0, 60);
}

/** 源 `collectUserQueries` 等价：只收 user 消息，key 即气泡 `data-query-key`。 */
export function collectUserQueries(msgs: ChatMsg[]): QueryIndexEntry[] {
  const out: QueryIndexEntry[] = [];
  for (const m of msgs) {
    if (m.role !== "user") continue;
    out.push({ key: m.key, text: getQueryDisplayText(m.text) });
  }
  return out;
}

export function QueryIndex({
  queries,
  activeKey,
  onJump,
}: {
  queries: QueryIndexEntry[];
  activeKey: string | null;
  onJump: (key: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  // 源 `scrollActiveBarIntoView`：高亮项保持在目录视口内（block nearest，不抢消息流滚动）。
  useEffect(() => {
    if (!activeKey) return;
    const root = rootRef.current;
    if (!root) return;
    const active = root.querySelector(".query-index__item--active") as HTMLElement | null;
    active?.scrollIntoView({ block: "nearest", behavior: "instant" as ScrollBehavior });
  }, [activeKey]);

  // 源口径：<2 条不渲染。
  if (queries.length < 2) return null;

  return (
    <div className="query-index" ref={rootRef} aria-label="对话定位">
      {queries.map((q) => (
        <div
          key={q.key}
          className={`query-index__item${q.key === activeKey ? " query-index__item--active" : ""}`}
          title={q.text || undefined}
          onClick={(e) => {
            e.stopPropagation();
            onJump(q.key);
          }}
        >
          <span className="query-index__item-text">{q.text}</span>
          <span className="query-index__item-bar" />
        </div>
      ))}
    </div>
  );
}
