// 专家卡片（源 expert-card.ts 去 lit 重写，类名/DOM 与源一致）。
// 行为语义原样：48px 头像 + 名称高亮 + tags + 2 行简介 + hover 浮出 查看详情/立即召唤。

import { Button } from "../../../shared/ui-kit/Button";
import type { ExpertInfo } from "../../../entities/expert/types";

export interface ExpertCardData extends ExpertInfo {
  expertTypeName?: string;
}

function stripMarkdown(text: string): string {
  if (!text) return "";
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/#{1,6}\s/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\n+/g, " ");
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLocaleLowerCase();
  const lq = q.toLocaleLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(lq, start);
  let k = 0;
  while (idx !== -1) {
    if (idx > start) parts.push(<span key={k++}>{text.slice(start, idx)}</span>);
    parts.push(
      <mark key={k++} className="expert-card__highlight">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    start = idx + q.length;
    idx = lower.indexOf(lq, start);
  }
  if (start < text.length) parts.push(<span key={k++}>{text.slice(start)}</span>);
  return <>{parts}</>;
}

export function ExpertCard({
  expert,
  searchQuery,
  onSummon,
  onViewDetail,
}: {
  expert: ExpertCardData;
  searchQuery: string;
  onSummon: (id: string) => void;
  onViewDetail: (id: string) => void;
}) {
  const tags = expert.expertTag
    ? [expert.expertTag]
    : expert.tags && expert.tags.length > 0
      ? expert.tags
      : expert.expertTypeName
        ? [expert.expertTypeName]
        : [];

  return (
    <div className="expert-card">
      <div className="expert-card__header">
        <div className="expert-card__avatar">
          {expert.expertPictureUrl ? (
            <img
              src={expert.expertPictureUrl}
              alt={expert.expertName}
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />
          ) : (
            <div className="expert-card__avatar-placeholder">👤</div>
          )}
        </div>
        <div className="expert-card__info">
          <h3 className="expert-card__name">
            <Highlight text={expert.expertName} query={searchQuery} />
          </h3>
          {tags.length > 0 && (
            <div className="expert-card__tags">
              {tags.map((t) => (
                <span key={t} className="expert-card__tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="expert-card__desc">
        <Highlight text={stripMarkdown(expert.expertBrief)} query={searchQuery} />
      </p>
      <div className="expert-card__actions">
        <Button
          onClick={(e) => {
            e.stopPropagation();
            onViewDetail(expert.id);
          }}
        >
          查看详情
        </Button>
        <Button
          type="primary"
          onClick={(e) => {
            e.stopPropagation();
            onSummon(expert.id);
          }}
        >
          立即召唤
        </Button>
      </div>
    </div>
  );
}
