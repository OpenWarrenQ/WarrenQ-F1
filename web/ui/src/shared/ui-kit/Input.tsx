// 输入框（源 `dui-input` 去 lit 化 React 重写）。
// 语义原样：hover 高亮边框、disabled 态、外部 value 变更回显（受控时跟随 prop），
// 事件以 `{ value }` 载荷经 onInput/onChange 透出（对标源 CustomEvent detail）。

import { useEffect, useState } from "react";
import type { CSSProperties, FocusEvent } from "react";

export interface InputProps {
  placeholder?: string;
  value?: string;
  defaultValue?: string;
  type?: "text" | "password";
  disabled?: boolean;
  required?: boolean;
  className?: string;
  style?: CSSProperties;
  onInput?: (detail: { value: string }) => void;
  onChange?: (detail: { value: string }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export function Input({
  placeholder = "",
  value,
  defaultValue = "",
  type = "text",
  disabled = false,
  required = false,
  className = "",
  style,
  onInput,
  onChange,
  onFocus,
  onBlur,
}: InputProps) {
  const [inner, setInner] = useState(value ?? defaultValue);
  // 源 willUpdate 每次同步 value → _value：受控 prop 变更后输入框正确回显。
  useEffect(() => {
    if (value !== undefined) setInner(value);
  }, [value]);

  return (
    <div
      className={`dui-input-wrapper${disabled ? " dui-input-wrapper--disabled" : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      <input
        autoComplete="new-password"
        className="dui-input"
        type={type}
        placeholder={placeholder}
        value={inner}
        disabled={disabled}
        required={required}
        onInput={(e) => {
          const v = e.currentTarget.value;
          if (value === undefined) setInner(v);
          onInput?.({ value: v });
        }}
        onChange={(e) => {
          const v = e.currentTarget.value;
          if (value === undefined) setInner(v);
          onChange?.({ value: v });
        }}
        onFocus={(_e: FocusEvent<HTMLInputElement>) => onFocus?.()}
        onBlur={(_e: FocusEvent<HTMLInputElement>) => onBlur?.()}
      />
    </div>
  );
}
