// 通用按钮（源 `dui-button` 去 lit 化 React 重写）。
// 数据/样式/行为语义原样：type/size 变体、danger/ghost/block、loading/disabled 阻断点击、
// icon 左右位、href 时渲染为 a。类名 `dui-btn*` 保持一致以复用样式。

import type { CSSProperties, MouseEvent, ReactNode } from "react";

export type ButtonType = "default" | "primary" | "dashed" | "link" | "text" | "danger";
export type ButtonSize = "large" | "middle" | "small";

export interface ButtonProps {
  type?: ButtonType;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  danger?: boolean;
  block?: boolean;
  ghost?: boolean;
  icon?: ReactNode;
  iconPosition?: "left" | "right";
  href?: string;
  target?: string;
  htmlType?: "button" | "submit" | "reset";
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
}

function LoadingIcon() {
  return (
    <span className="dui-btn__icon dui-btn__loading-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10" strokeOpacity="0.3" />
        <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function Button({
  type = "default",
  size = "middle",
  disabled = false,
  loading = false,
  danger = false,
  block = false,
  ghost = false,
  icon,
  iconPosition = "left",
  href,
  target,
  htmlType = "button",
  className = "",
  style,
  children,
  onClick,
}: ButtonProps) {
  const classes = [
    "dui-btn",
    `dui-btn--${type}`,
    `dui-btn--${size}`,
    disabled ? "dui-btn--disabled" : "",
    loading ? "dui-btn--loading" : "",
    danger ? "dui-btn--danger" : "",
    block ? "dui-btn--block" : "",
    ghost ? "dui-btn--ghost" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  function handleClick(e: MouseEvent<HTMLElement>) {
    if (disabled || loading) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onClick?.(e);
  }

  const iconNode = loading ? (
    <LoadingIcon />
  ) : icon ? (
    <span className="dui-btn__icon">{icon}</span>
  ) : null;
  const content =
    iconPosition === "right" ? (
      <>
        {children}
        {iconNode}
      </>
    ) : (
      <>
        {iconNode}
        {children}
      </>
    );

  if (type === "link" || href) {
    return (
      <a
        className={classes}
        style={style}
        href={href || "javascript:void(0)"}
        target={target || "_self"}
        aria-disabled={disabled || loading}
        onClick={handleClick}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      className={classes}
      style={style}
      type={htmlType}
      disabled={disabled || loading}
      onClick={handleClick}
    >
      {content}
    </button>
  );
}
