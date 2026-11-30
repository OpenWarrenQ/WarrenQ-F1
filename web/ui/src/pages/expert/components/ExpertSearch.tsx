// 专家搜索（源 expert-search.ts 去 lit 重写，类名/DOM 与源一致）。
// 行为语义原样：28px 高 / 196px 宽 / 300ms 防抖 / 清空按钮。

import { useEffect, useRef, useState } from "react";

export function ExpertSearch({
  query,
  onSearch,
}: {
  query: string;
  onSearch: (q: string) => void;
}) {
  const [value, setValue] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setValue(query), [query]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function emit(v: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => onSearch(v), 300);
  }

  return (
    <div className="expert-search">
      <span className="expert-search__icon" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="6.5" cy="6.5" r="5" stroke="#8E9091" strokeWidth="1.5" />
          <line x1="10.5" y1="10.5" x2="14" y2="14" stroke="#8E9091" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </span>
      <input
        type="text"
        className="expert-search__input"
        placeholder="搜索专家名称"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          emit(e.target.value);
        }}
      />
      <button
        type="button"
        className={`expert-search__clear${value.length > 0 ? " expert-search__clear--visible" : ""}`}
        aria-label="清空搜索"
        onClick={() => {
          setValue("");
          if (timer.current) clearTimeout(timer.current);
          onSearch("");
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <g clipPath="url(#clip0_close_circle_fill)">
            <path
              d="M7.9998 0.800781C3.9998 0.800781 0.799805 4.00078 0.799805 8.00078C0.799805 12.0008 3.9998 15.2008 7.9998 15.2008C11.9998 15.2008 15.1998 12.0008 15.1998 8.00078C15.1998 4.00078 11.9998 0.800781 7.9998 0.800781ZM10.1998 9.50078C10.3998 9.70078 10.3998 10.0008 10.1998 10.2008C10.0998 10.3008 9.9998 10.3008 9.7998 10.3008C9.5998 10.3008 9.4998 10.3008 9.3998 10.2008L7.9998 8.70078L6.4998 10.2008C6.3998 10.3008 6.2998 10.3008 6.0998 10.3008C5.8998 10.3008 5.7998 10.3008 5.6998 10.2008C5.4998 10.0008 5.4998 9.70078 5.6998 9.50078L7.2998 8.00078L5.7998 6.50078C5.5998 6.30078 5.5998 6.00078 5.7998 5.80078C5.9998 5.60078 6.2998 5.60078 6.4998 5.80078L7.9998 7.30078L9.4998 5.80078C9.6998 5.60078 9.9998 5.60078 10.1998 5.80078C10.3998 6.00078 10.3998 6.30078 10.1998 6.50078L8.6998 8.00078L10.1998 9.50078Z"
              fill="currentColor"
            />
          </g>
          <defs>
            <clipPath id="clip0_close_circle_fill">
              <rect width="16" height="16" fill="white" />
            </clipPath>
          </defs>
        </svg>
      </button>
    </div>
  );
}
