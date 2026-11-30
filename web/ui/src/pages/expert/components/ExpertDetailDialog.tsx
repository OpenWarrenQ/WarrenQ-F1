// 专家详情对话框（源 expert-detail-dialog.ts 去 lit 重写，类名/DOM 与源一致）。
// 行为语义原样：遮罩点击关闭 / 头像+名称+关闭 / 简述 / 擅长领域 / 示例提问 / 底部立即召唤。
// 底层未接：召唤与示例提问仅回调给父组件做 mock 提示。

import { Button } from "../../../shared/ui-kit/Button";
import type { ExpertInfo } from "../../../entities/expert/types";

export interface ExpertDetailData extends ExpertInfo {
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

export function ExpertDetailDialog({
  expert,
  prompts,
  onClose,
  onSummon,
  onPrompt,
}: {
  expert: ExpertDetailData;
  prompts: string[];
  onClose: () => void;
  onSummon: (id: string) => void;
  onPrompt: (id: string, prompt: string) => void;
}) {
  const tags = expert.expertTag ? [expert.expertTag] : [];
  const fields = expert.expertFieldList ?? [];
  const brief = stripMarkdown(expert.expertBrief);

  return (
    <div className="detail-dialog" onClick={onClose}>
      <div
        className="detail-dialog__panel"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-dialog__header">
          <div className="detail-dialog__avatar">
            {expert.expertPictureUrl ? (
              <img
                src={expert.expertPictureUrl}
                alt={expert.expertName}
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <div className="detail-dialog__avatar-placeholder">👤</div>
            )}
          </div>
          <div className="detail-dialog__title-block">
            <div className="detail-dialog__name-row">
              <h3 className="detail-dialog__name">{expert.expertName}</h3>
              <button type="button" className="detail-dialog__close" aria-label="关闭" onClick={onClose}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
            {tags.length > 0 && (
              <div className="detail-dialog__tags">
                {tags.map((t) => (
                  <span key={t} className="detail-dialog__tag">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {brief && <p className="detail-dialog__brief">{brief}</p>}

        {fields.length > 0 && (
          <section className="detail-dialog__section">
            <p className="detail-dialog__section-title">擅长领域</p>
            <div className="detail-dialog__expertise">
              {fields.map((t) => (
                <span key={t} className="detail-dialog__expertise-item">
                  {t}
                </span>
              ))}
            </div>
          </section>
        )}

        {prompts.length > 0 && (
          <section className="detail-dialog__section">
            <p className="detail-dialog__section-title">试试这样问我</p>
            <div className="detail-dialog__prompts">
              {prompts.map((p) => (
                <button key={p} type="button" className="detail-dialog__prompt" onClick={() => onPrompt(expert.id, p)}>
                  <span className="detail-dialog__prompt-text">{p}</span>
                  <svg className="detail-dialog__prompt-arrow" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 2l4 4-4 4" />
                  </svg>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="detail-dialog__footer">
          <Button type="primary" size="large" block onClick={() => onSummon(expert.id)}>
            立即召唤
          </Button>
        </div>
      </div>
    </div>
  );
}
