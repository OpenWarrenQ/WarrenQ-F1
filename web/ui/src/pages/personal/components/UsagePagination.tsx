// 用量页局部：分页（参照新版 `jy-pagination`：总数 + 尺码切换 + 跳页 + 上下页）。
// 复用公共 Button/Select/Input（dui 全局样式），只放 personal 下。

import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui-kit/Button";
import { Select } from "../../../shared/ui-kit/Select";
import { Input } from "../../../shared/ui-kit/Input";

const SIZE_OPTIONS = [10, 20, 50];

export function UsagePagination({
  current,
  pageSize,
  total,
  onChange,
}: {
  current: number;
  pageSize: number;
  total: number;
  onChange: (current: number, pageSize: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const [jump, setJump] = useState(String(current));

  useEffect(() => {
    setJump(String(current));
  }, [current]);

  const go = (p: number): void => {
    const next = Math.min(Math.max(1, Math.floor(p) || 1), totalPages);
    if (next !== current) onChange(next, pageSize);
    else setJump(String(current));
  };

  return (
    <div className="usage-pagination">
      <span className="usage-pagination__total">{`总${total}条记录`}</span>
      <Button type="default" disabled={current <= 1} onClick={() => go(current - 1)}>
        上一页
      </Button>
      <span className="usage-pagination__info">
        {current} / {totalPages}
      </span>
      <Button type="default" disabled={current >= totalPages} onClick={() => go(current + 1)}>
        下一页
      </Button>
      <Select
        value={String(pageSize)}
        options={SIZE_OPTIONS.map((s) => ({ label: `${s}条/页`, value: String(s) }))}
        onChange={(d) => {
          const next = Number(d.value) || 10;
          if (next !== pageSize) onChange(1, next);
        }}
      />
      <span className="usage-pagination__jump">
        <Input
          value={jump}
          placeholder="页码"
          onInput={(d) => setJump(d.value.replace(/[^\d]/g, ""))}
          onChange={(d) => setJump(d.value.replace(/[^\d]/g, ""))}
        />
        <Button
          type="default"
          onClick={() => {
            const p = Number(jump);
            if (Number.isFinite(p) && p >= 1) go(p);
            else setJump(String(current));
          }}
        >
          跳转
        </Button>
      </span>
    </div>
  );
}
