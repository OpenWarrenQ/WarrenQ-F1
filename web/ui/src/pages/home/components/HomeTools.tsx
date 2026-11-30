// 效率工具卡片（对标源 `ui/src/ui/views/home/tools/home-tools.ts`，React 重写）。
// 结构/类名原样：头部图标 + 标题 +（>4 项时）分页 + 管理；内容 2 列 × 4 项，
// 卡片点击仅回调宿主（终端 FunctionCode 能力已下线），管理按钮交由宿主打开弹窗。

import { useEffect, useState } from "react";
import {
  EFFICIENCY_TOOL_PAGE_SIZE,
  getEfficiencyPageCount,
  getEfficiencyPageItems,
  type EfficiencyTool,
} from "../homeToolsData";
import { EfficiencyIcon } from "./EfficiencyIcon";

function ArrowIcon({ rotated = false }: { rotated?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      style={rotated ? { transform: "rotate(180deg)" } : undefined}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M3.431 10.817C3.255 10.642 3.255 10.357 3.431 10.181L7.613 5.999L3.431 1.817C3.255 1.642 3.255 1.357 3.431 1.181C3.607 1.005 3.892 1.005 4.067 1.181L8.567 5.681C8.652 5.765 8.699 5.88 8.699 5.999C8.699 6.119 8.652 6.233 8.567 6.317L4.067 10.817C3.892 10.993 3.607 10.993 3.431 10.817Z"
        fill="#4D4E4F"
      />
    </svg>
  );
}

export function HomeTools({
  tools,
  onManage,
  onToolClick,
}: {
  tools: readonly EfficiencyTool[];
  onManage: () => void;
  onToolClick?: (tool: EfficiencyTool) => void;
}) {
  const [page, setPage] = useState(0);
  const totalPages = getEfficiencyPageCount(tools.length);
  const showSwitch = tools.length > EFFICIENCY_TOOL_PAGE_SIZE;
  const pageItems = getEfficiencyPageItems(tools, page);

  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(0, totalPages - 1)));
  }, [totalPages]);

  function handleItemClick(tool: EfficiencyTool) {
    onToolClick?.(tool);
  }

  return (
    <div className="home-tools">
      <div className="home-tools__card" role="region" aria-label="效率工具">
        <div className="home-tools__header">
          <div className="home-tools__header-left" aria-label="效率工具">
            <span className="home-tools__header-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M5.55545 2.44531H3.33322C2.84231 2.44531 2.44434 2.84328 2.44434 3.3342V5.55642C2.44434 6.04734 2.84231 6.44531 3.33322 6.44531H5.55545C6.04637 6.44531 6.44434 6.04734 6.44434 5.55642V3.3342C6.44434 2.84328 6.04637 2.44531 5.55545 2.44531Z"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M11.5552 13.7765C12.7825 13.7765 13.7775 12.7816 13.7775 11.5543C13.7775 10.327 12.7825 9.33203 11.5552 9.33203C10.3279 9.33203 9.33301 10.327 9.33301 11.5543C9.33301 12.7816 10.3279 13.7765 11.5552 13.7765Z"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M6.44434 9.55469L2.44434 13.5547"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M2.44434 9.55469L6.44434 13.5547"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M11.171 2.28841L9.15673 5.77641C8.98607 6.07241 9.1994 6.44307 9.54162 6.44307H13.5692C13.9114 6.44307 14.1247 6.07241 13.9541 5.77641L11.9398 2.28841C11.7692 1.99241 11.3407 1.99241 11.1701 2.28841H11.171Z"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="home-tools__title">效率工具</span>
          </div>
          <div className="home-tools__header-right">
            {showSwitch && (
              <>
                <span className="home-tools__switch" aria-label="分页切换">
                  <button
                    type="button"
                    className="home-tools__switch-btn"
                    aria-label="上一页"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    <ArrowIcon rotated />
                  </button>
                  <span className="home-tools__switch-text" aria-live="polite">
                    {page + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    className="home-tools__switch-btn"
                    aria-label="下一页"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  >
                    <ArrowIcon />
                  </button>
                </span>
                <span className="home-tools__divider" aria-hidden="true" />
              </>
            )}
            <button type="button" className="home-tools__manage" onClick={onManage}>
              <span>管理</span>
              <ArrowIcon />
            </button>
          </div>
        </div>
        <div className="home-tools__content">
          {pageItems.map((tool) => (
            <button
              key={tool.id}
              type="button"
              className="home-tools__item"
              title={tool.label}
              data-tool-id={tool.id}
              onClick={() => handleItemClick(tool)}
            >
              <span className="home-tools__item-icon" aria-hidden="true">
                <EfficiencyIcon iconKey={tool.iconKey} size={20} />
              </span>
              <span className="home-tools__item-label">{tool.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
