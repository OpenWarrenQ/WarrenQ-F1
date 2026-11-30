// 用量页局部：时间分段器（参照新版 `jy-segmented`，24h/7d/1m/all）。
// 只放 personal 下，不进 shared（仅此页用，见 06 §1）。

import type { UsageDateRange } from "../../../entities/usage/types";

const OPTIONS: Array<{ id: UsageDateRange; label: string }> = [
  { id: "24h", label: "最近24小时" },
  { id: "7d", label: "近7天" },
  { id: "1m", label: "近1月" },
  { id: "all", label: "全部" },
];

export function UsageRangeSegmented({
  value,
  onChange,
}: {
  value: UsageDateRange;
  onChange: (r: UsageDateRange) => void;
}) {
  return (
    <div className="usage-segmented" role="tablist" aria-label="时间范围">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={`usage-segmented__item${value === o.id ? " usage-segmented__item--active" : ""}`}
          onClick={() => {
            if (value !== o.id) onChange(o.id);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
