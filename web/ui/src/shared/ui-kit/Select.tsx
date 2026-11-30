// 下拉单选（融合源 `dui-select` + `ui-select` 去 lit 化 React 重写）。
// dui-select 语义：点击展开/收起、选值后 `change {value, option}`、点击外部关闭；
// ui-select 语义：label 前缀、option disabled、Esc 关闭、空态“没有可选项”、选中打勾。

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { CaretDownIcon, CheckIcon } from "./icons";

export interface SelectOption {
  label: string;
  value: string;
  icon?: string;
  disabled?: boolean;
}

export interface SelectChangeDetail {
  value: string;
  option: SelectOption;
}

export interface SelectProps {
  options: SelectOption[];
  placeholder?: string;
  value?: string;
  defaultValue?: string;
  disabled?: boolean;
  label?: string;
  className?: string;
  style?: CSSProperties;
  onChange?: (detail: SelectChangeDetail) => void;
}

export function Select({
  options,
  placeholder = "",
  value,
  defaultValue = "",
  disabled = false,
  label = "",
  className = "",
  style,
  onChange,
}: SelectProps) {
  const [inner, setInner] = useState(value ?? defaultValue);
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (value !== undefined) setInner(value);
  }, [value]);

  // 点击外部关闭（对标源 document click capture）。
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setExpanded(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", esc);
    };
  }, [expanded]);

  const selected = options.find((o) => o.value === inner) ?? null;
  const displayText = selected ? selected.label : placeholder;

  function pick(option: SelectOption) {
    if (disabled || option.disabled) return;
    if (value === undefined) setInner(option.value);
    setExpanded(false);
    onChange?.({ value: option.value, option });
  }

  return (
    <div
      ref={rootRef}
      className={`dui-select-host${className ? ` ${className}` : ""}`}
      style={style}
    >
      <div
        className={`dui-select${disabled ? " dui-select--disabled" : ""}`}
        role="combobox"
        aria-expanded={expanded}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) setExpanded((v) => !v);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          } else if (e.key === "Escape") {
            setExpanded(false);
          }
        }}
      >
        {label ? <span className="dui-select__label">{label}</span> : null}
        <div className="dui-select__value">
          {selected?.icon ? (
            <img className="dui-select__selected-icon" src={selected.icon} alt="" />
          ) : null}
          <span className={inner ? "" : "dui-select__placeholder"}>{displayText}</span>
        </div>
        <span className="dui-select__icon" aria-hidden="true">
          <CaretDownIcon size={16} />
        </span>
      </div>
      {expanded ? (
        <div className="dui-select__dropdown" role="listbox">
          {options.length === 0 ? (
            <div className="dui-select__empty">没有可选项</div>
          ) : (
            options.map((option) => {
              const active = option.value === inner;
              return (
                <div
                  key={option.value}
                  className={`dui-select__option${active ? " dui-select__option--active" : ""}${option.disabled ? " is-disabled" : ""}`}
                  role="option"
                  aria-selected={active}
                  aria-disabled={option.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    pick(option);
                  }}
                >
                  {option.icon ? (
                    <img className="dui-select__option-icon" src={option.icon} alt="" />
                  ) : null}
                  <span className="dui-select__option-label">{option.label}</span>
                  {active ? (
                    <span className="dui-select__option-check" aria-hidden="true">
                      <CheckIcon size={16} />
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
