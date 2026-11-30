// 滚动联动 Hook：对标源 `ui/src/ui/views/conversation-core/query-index.ts`
//（`QueryIndexSync`）的 React 等价实现。
// - 点击跳转：按 `[data-query-key]` 找用户气泡，`scrollIntoView instant/block:start`；
// - 滚动高亮：rAF 节流，按视口中线最近的用户气泡切 `activeKey`；
// - 主会话与子代理覆盖层各用一个实例（分别传各自的 scroll 容器 + msgs + threadKey），
//   覆盖层打开时主会话实例被盖住、覆盖层实例显示栈顶子会话目录，与源钻取态切数据源等价。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ChatMsg } from "../../api/items";
import { collectUserQueries } from "./QueryIndex";

function queryEscape(key: string): string {
  try {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(key);
  } catch {
    // ignore，走原文回退。
  }
  return key;
}

export function useQueryIndexSync(
  msgs: ChatMsg[],
  scrollContainerRef: RefObject<HTMLDivElement | null>,
  threadKey?: string | null,
) {
  const queries = useMemo(() => collectUserQueries(msgs), [msgs]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const rafRef = useRef<number | null>(null);

  // 切线程重置高亮（新开对话从头看；同线程新消息不重置，由滚动联动自然跟随）。
  useEffect(() => {
    setActiveKey(null);
  }, [threadKey]);

  useEffect(() => () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const updateActiveOnScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const userElements = container.querySelectorAll<HTMLElement>("[data-query-key]");
    if (userElements.length < 2) {
      setActiveKey((prev) => (prev === null ? prev : null));
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const center = containerRect.top + containerRect.height / 2;
    let closest: string | null = null;
    let minDist = Infinity;
    for (const el of userElements) {
      const rect = el.getBoundingClientRect();
      const elCenter = rect.top + rect.height / 2;
      const dist = Math.abs(elCenter - center);
      if (dist < minDist) {
        minDist = dist;
        closest = el.getAttribute("data-query-key");
      }
    }
    if (closest) {
      setActiveKey((prev) => (prev === closest ? prev : closest));
    }
  }, [scrollContainerRef]);

  /** rAF 节流的滚动处理，直接挂到 scroll 容器的 onScroll。 */
  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      updateActiveOnScroll();
    });
  }, [updateActiveOnScroll]);

  /** 点击目录跳转到对应提问（源 `scrollToQuery` 等价，instant 直达）。 */
  const scrollToQuery = useCallback(
    (key: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const scope: ParentNode = container;
      const el =
        (scope.querySelector(`[data-query-key="${queryEscape(key)}"]`) as HTMLElement | null) ??
        (document.querySelector(`[data-query-key="${queryEscape(key)}"]`) as HTMLElement | null);
      if (!el) return;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setActiveKey(key);
      try {
        el.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "start" });
      } catch {
        el.scrollIntoView();
      }
    },
    [scrollContainerRef],
  );

  return { queries, activeKey, handleScroll, scrollToQuery, updateActiveOnScroll };
}
