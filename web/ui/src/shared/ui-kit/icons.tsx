// 通用图标（源 `ui/src/ui/icons/shared.ts` / `chat-standalone.ts` /
// `dropdown-select.ts` 尾内联图标，去 lit 化 React 重写）。
// SVG path 数据与源逐字一致；仅 ui-kit 实际用到的按需移植。
// 安全：只渲染本文件静态白名单，不渲染外部/后端字符串。

import type { CSSProperties } from "react";

export interface KitIconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/** 下拉 chevron（源 `shared.ts:caretDownFill`，16 系 currentColor 实心三角）。 */
export function CaretDownIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M10.865 5H5.13504C4.2872 5 3.82405 5.98886 4.36682 6.64018L7.23178 10.0781C7.63157 10.5579 8.36843 10.5579 8.76822 10.0781L11.6332 6.64018C12.176 5.98886 11.7128 5 10.865 5Z" />
    </svg>
  );
}

/** 选中打勾（源 `chat-standalone.ts:checkLine`，`stroke #0080FF` 硬编码色与源一致）。 */
export function CheckIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M14.6663 3L5.99967 12.3333L1.33301 7.66667"
        stroke="#0080FF"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 搜索（源 `dropdown-select.ts` 尾 `searchIcon`，currentColor 16 系）。 */
export function SearchIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={style}
    >
      <path
        d="M11.225 11.225 14 14"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** 文件夹（源 `dropdown-select.ts` 尾 `folderIcon`，currentColor 16 系，footer 默认图标）。 */
export function FolderIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={style}
    >
      <path
        d="M1.75 4.75A1.75 1.75 0 0 1 3.5 3h2.087c.464 0 .909.184 1.237.512l.914.913c.187.187.44.292.705.292H12.5A1.75 1.75 0 0 1 14.25 6.5v5.25A1.75 1.75 0 0 1 12.5 13.5h-9A1.75 1.75 0 0 1 1.75 11.75v-7Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M1.75 6.25h12.5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 复制（源 `icons.ts:copy`，`#1E1F1F` 硬编码与源一致）。 */
export function CopyIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <rect x="2" y="5" width="9" height="9" rx="1" stroke="#1E1F1F" strokeWidth="1.2" />
      <path
        d="M11 11H13C13.5523 11 14 10.5523 14 10V3C14 2.44772 13.5523 2 13 2H6C5.44772 2 5 2.44772 5 3V5"
        stroke="#1E1F1F"
        strokeWidth="1.2"
      />
    </svg>
  );
}

/** 删除（源 `icons.ts:trash`，`#F53F3F` 硬编码与源一致，hover 红）。 */
export function TrashIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M2 4L14 4" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M3.5 4V13C3.5 13.5523 3.94772 14 4.5 14H11.5C12.0523 14 12.5 13.5523 12.5 13V4"
        stroke="#F53F3F"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M6.5 7V11" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.5 7V11" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M6 4V3C6 2.44772 6.44772 2 7 2H9C9.55228 2 10 2.44772 10 3V4"
        stroke="#F53F3F"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 分享（源 `chat-standalone.ts:shareLine`，`#1E1F1F` 硬编码与源一致）。 */
export function ShareIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M13.5 9.67252V12.5833C13.5 13.0896 13.0896 13.5 12.5833 13.5H3.41667C2.91041 13.5 2.5 13.0896 2.5 12.5833V3.41667C2.5 2.91041 2.91041 2.5 3.41667 2.5H7.08333"
        stroke="#1E1F1F"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 4.04466C9.54545 3.72851 7 4.99312 7 11"
        stroke="#1E1F1F"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M12 2L14 4L12 6" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 朗读（源 `icons.ts:volume2`，feather 24 系描边，currentColor）。 */
export function VolumeIcon({ size = 16, className, style }: KitIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );
}
