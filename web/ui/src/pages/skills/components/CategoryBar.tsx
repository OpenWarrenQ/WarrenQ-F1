// 广场分类栏（对标源 skills-page.ts renderCategoryFilter）。
// 常显「全部」pill + 远端全部分类（点击分类进 all）；右侧有卡片时显示批量管理按钮
// （进入批量模式后隐藏，操作行由 SkillsPanel 在分类栏与内容区之间渲染）。

import type { SkillCategoryVo } from "../../../entities/skillMarket/types";

export function CategoryBar(props: {
  categories: SkillCategoryVo[];
  activeCategory: string;
  hasMarketCards: boolean;
  batchMode?: boolean;
  onCategory: (code: string) => void;
  onBatchToggle?: () => void;
}) {
  return (
    <div className="skills-categories">
      <div className="skills-categories__left" role="tablist" aria-label="技能分类">
        <button
          type="button"
          role="tab"
          aria-selected={!props.activeCategory ? "true" : "false"}
          className={`skills-category${!props.activeCategory ? " skills-category--active" : ""}`}
          onClick={() => props.onCategory("")}
        >
          全部
        </button>
        {props.categories.map((c) => (
          <button
            key={c.code}
            type="button"
            role="tab"
            aria-selected={props.activeCategory === c.code ? "true" : "false"}
            className={`skills-category${props.activeCategory === c.code ? " skills-category--active" : ""}`}
            onClick={() => props.onCategory(c.code)}
          >
            {c.name}
          </button>
        ))}
      </div>
      <div className="skills-categories__right">
        {props.hasMarketCards && !props.batchMode ? (
          <button
            type="button"
            className="skills-category skills-category--batch"
            onClick={props.onBatchToggle}
          >
            <span className="skills-category__icon" aria-hidden="true">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M7.92812 10.249C8.28249 10.249 8.61039 10.0615 8.79006 9.75603L10.7018 6.50603C10.8858 6.19309 10.8858 5.80496 10.7018 5.49201L8.79006 2.24202C8.61039 1.93657 8.28249 1.74902 7.92812 1.74902H4.07199C3.71763 1.74902 3.38973 1.93656 3.21006 2.242L1.29826 5.492C1.11416 5.80495 1.11416 6.1931 1.29826 6.50605L3.21006 9.75605C3.38973 10.0615 3.71763 10.249 4.07199 10.249H7.92812Z" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
                <path d="M6 7.24902C6.69035 7.24902 7.25 6.68937 7.25 5.99902C7.25 5.30867 6.69035 4.74902 6 4.74902C5.30965 4.74902 4.75 5.30867 4.75 5.99902C4.75 6.68937 5.30965 7.24902 6 7.24902Z" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
              </svg>
            </span>
            批量管理
          </button>
        ) : null}
      </div>
    </div>
  );
}
