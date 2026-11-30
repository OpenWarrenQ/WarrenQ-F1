// 开关（源 `dui-switch` 去 lit 化 React 重写）。
// 语义原样：click 切换（label 双击问题源已用 click 而非 change）、disabled/loading 阻断、
// Enter/Space 键盘切换、focus 光晕、checkedChildren/unCheckedChildren 文案位。

import { useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  loading?: boolean;
  size?: "small" | "default" | "large";
  checkedChildren?: string | null;
  unCheckedChildren?: string | null;
  childrenBefore?: boolean;
  onChange?: (checked: boolean) => void;
}

export function Switch({
  checked,
  defaultChecked = false,
  disabled = false,
  loading = false,
  size = "default",
  checkedChildren = null,
  unCheckedChildren = null,
  childrenBefore = false,
  onChange,
}: SwitchProps) {
  const [inner, setInner] = useState(defaultChecked);
  const [focused, setFocused] = useState(false);
  const value = checked ?? inner;

  function toggle(e: MouseEvent | KeyboardEvent) {
    e.stopPropagation();
    e.preventDefault();
    if (disabled || loading) return;
    const next = !value;
    if (checked === undefined) setInner(next);
    onChange?.(next);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLLabelElement>) {
    if (e.key === "Enter" || e.key === " ") toggle(e);
  }

  const label =
    !childrenBefore && checkedChildren === null && unCheckedChildren === null
      ? null
      : (childrenBefore || (!childrenBefore && (checkedChildren !== null || unCheckedChildren !== null))) && (
          <span className={value ? "dui-switch__checked" : "dui-switch__unchecked"}>
            {value ? checkedChildren : unCheckedChildren}
          </span>
        );

  return (
    <label
      className={`dui-switch dui-switch--${size}${disabled ? " disabled" : ""}${loading ? " is-loading" : ""}`}
      tabIndex={disabled ? -1 : 0}
      role="switch"
      aria-checked={value}
      aria-disabled={disabled}
      onClick={toggle}
      onKeyDown={handleKeyDown}
      onFocus={() => {
        if (!disabled) setFocused(true);
      }}
      onBlur={() => setFocused(false)}
    >
      {childrenBefore ? label : null}
      <input type="checkbox" checked={value} disabled={disabled} readOnly style={{ display: "none" }} />
      <span className={`dui-switch__slider${value ? " dui-switch__slider-checked" : ""}`}>
        {loading ? <span className="dui-switch__loading-icon-small" /> : null}
      </span>
      {!childrenBefore ? label : null}
      {focused && !disabled ? <span className="dui-switch__focus-ring" /> : null}
    </label>
  );
}
