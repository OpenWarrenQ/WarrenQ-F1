// 搜索关键词高亮（对标源 skills-highlight.ts，React 版）。
// 文本中首处匹配（不区分大小写）包 <mark class="skill-highlight">。

import type { ReactNode } from "react";

export function highlight(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="skill-highlight">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}
