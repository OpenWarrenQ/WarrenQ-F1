// 分类筛选（源 category-filter.ts 去 lit 重写，类名/DOM 与源一致）。
// 行为语义原样：有边框标签，选中态蓝边框蓝字白底；首项“全部”。

import type { ExpertCategory } from "../../../entities/expert/types";

export function CategoryFilter({
  categories,
  selectedId,
  onSelect,
}: {
  categories: ExpertCategory[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  return (
    <div className="category-filter">
      <button
        type="button"
        className={`category-filter__btn${selectedId === null ? " category-filter__btn--active" : ""}`}
        onClick={() => onSelect(null)}
      >
        全部
      </button>
      {categories.map((cat) => (
        <button
          key={cat.id}
          type="button"
          className={`category-filter__btn${selectedId === cat.id ? " category-filter__btn--active" : ""}`}
          onClick={() => onSelect(cat.id)}
        >
          {cat.typeName}
        </button>
      ))}
    </div>
  );
}
