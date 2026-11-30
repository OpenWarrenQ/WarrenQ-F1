// 下拉选择（源 `dropdown-select` 去 lit 化 React 重写，深对齐版）。
// 与源逐项对齐：trigger 默认样式 + agent-select/primary/cron-filter/form-select
// 四 variant + fullWidth；getTriggerDisplay（trim、多选无拼接）；renderIcon 四形态
// 语义（initial 首字符大写/"?"兜底、bg 仅显式提供时写、svg/node 挂 title）；item 用
// <button disabled>（readonly 保持全透明度）；moveActive 空列表→-1；搜索框
// Esc 关闭、打开时 focus+select、列表 mouseleave 清焦点；footer 默认不渲染
// （footerLabel 显式传值才出现，如技能面板"导入技能"）、
// 点击后派发 onFooterClick 并关闭；placement 与源 updatePlacement 同式（gap 8、
// preferred 回退 350、auto 翻面、左右溢出右对齐、视口钳位、可用高度回写 maxHeight）；
// 面板类 `--placement/--alignment/--variant-X`、role=dialog、点击止冒泡；
// body 下共享 portal 容器（对标源 sharedPanelContainer）。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "./Tooltip";
import { CaretDownIcon, CheckIcon, FolderIcon, SearchIcon } from "./icons";

export type DropdownSelectIcon =
  | { kind: "initial"; value?: string; backgroundColor?: string; color?: string }
  | { kind: "node"; node: ReactNode; backgroundColor?: string; color?: string; title?: string }
  | { kind: "svg"; markup: string; backgroundColor?: string; color?: string; title?: string }
  | { kind: "image"; src: string; alt?: string; backgroundColor?: string };

export interface DropdownSelectItem {
  id: string;
  label: string;
  description?: string;
  /** 行右侧灰色小字（与 description 第二行不同，meta 与 label 同行右对齐）。 */
  meta?: string;
  icon?: DropdownSelectIcon;
  disabled?: boolean;
  /** 只读项：展示但不可选（button disabled、全透明度、无高亮）。 */
  readonly?: boolean;
  group?: string;
  /** 调用方附载数据，本组件不解析，供 renderItemTooltip 消费。 */
  tooltipData?: unknown;
}

export interface DropdownSelectChangeDetail {
  value: string;
  item: DropdownSelectItem | null;
  values?: string[];
}

export interface DropdownSelectProps {
  items: DropdownSelectItem[];
  value?: string;
  multiple?: boolean;
  values?: string[];
  placeholder?: string;
  showSelectedValue?: boolean;
  triggerLabel?: string;
  triggerIcon?: DropdownSelectIcon | null;
  open?: boolean;
  defaultOpen?: boolean;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  panelWidth?: string;
  panelMaxHeight?: string;
  /** 面板 z-index 覆盖（默认走 CSS 30；弹窗内传 1100 浮于遮罩上）。 */
  panelZIndex?: number;
  fullWidth?: boolean;
  variant?: string;
  placement?: "auto" | "top" | "bottom";
  hideCheckmark?: boolean;
  hideTriggerTitle?: boolean;
  footerLabel?: string;
  renderHeader?: () => ReactNode;
  renderList?: () => ReactNode;
  renderFooter?: () => ReactNode;
  renderItemTooltip?: (
    item: DropdownSelectItem,
    anchorY: number,
    panelRightEdgePx: number,
    panelLeftEdgePx?: number,
  ) => ReactNode;
  onFooterClick?: () => void;
  onOpenChange?: (open: boolean) => void;
  onChange?: (detail: DropdownSelectChangeDetail) => void;
}

/** 对标源 renderIcon：四形态 DOM/类/样式语义一致（node 即源 template 的 React 映射）。 */
export function renderDropdownIcon(
  icon: DropdownSelectIcon | null | undefined,
  fallbackLabel = "",
  options?: { hideTitle?: boolean },
): ReactNode {
  if (!icon) return null;
  const bgStyle = icon.backgroundColor ? { background: icon.backgroundColor } : undefined;
  if (icon.kind === "initial") {
    const raw = (icon.value ?? fallbackLabel).trim();
    const text = raw ? raw.charAt(0).toUpperCase() : "?";
    return (
      <span className="dropdown-select__item-icon" style={bgStyle}>
        {text}
      </span>
    );
  }
  if (icon.kind === "image") {
    return (
      <span className="dropdown-select__item-icon dropdown-select__item-icon--image" style={bgStyle}>
        <img style={{ width: "100%" }} alt={icon.alt ?? fallbackLabel} src={icon.src} />
      </span>
    );
  }
  const title = options?.hideTitle ? undefined : ((icon.title ?? fallbackLabel) || undefined);
  if (icon.kind === "svg") {
    return (
      <span
        className="dropdown-select__item-icon dropdown-select__item-icon--svg"
        style={bgStyle}
        aria-hidden="true"
        title={title}
        dangerouslySetInnerHTML={{ __html: icon.markup }}
      />
    );
  }
  return (
    <span
      className="dropdown-select__item-icon dropdown-select__item-icon--svg"
      style={bgStyle}
      aria-hidden="true"
      title={title}
    >
      {icon.node}
    </span>
  );
}

/** 跨实例共享的 body 锚点容器（对标源 sharedPanelContainer，避免 body 堆积空容器）。 */
let sharedPanelContainer: HTMLDivElement | null = null;

/** 稳定空数组：默认参数若用 `[]`，每次渲染都是新引用，会把 values 同步 effect 变成死循环。 */
const EMPTY_VALUES: string[] = [];

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function getSharedPanelContainer(): HTMLDivElement {
  if (!sharedPanelContainer || !sharedPanelContainer.isConnected) {
    const container = document.createElement("div");
    container.style.position = "absolute";
    container.style.top = "0";
    container.style.left = "0";
    container.style.width = "0";
    container.style.height = "0";
    document.body.appendChild(container);
    sharedPanelContainer = container;
  }
  return sharedPanelContainer;
}

interface PanelPlacement {
  placement: "top" | "bottom";
  alignment: "left" | "right";
  top: number | null;
  bottom: number | null;
  left: number | null;
  right: number | null;
  maxHeight: string;
  rightEdge: number;
  leftEdge: number;
}

export function DropdownSelect({
  items,
  value = "",
  multiple = false,
  values = EMPTY_VALUES,
  placeholder = "请选择",
  showSelectedValue = true,
  triggerLabel = "",
  triggerIcon,
  open,
  defaultOpen = false,
  disabled = false,
  searchable = true,
  searchPlaceholder = "搜索技能名称",
  panelWidth = "360px",
  panelMaxHeight = "350px",
  panelZIndex,
  fullWidth = false,
  variant = "",
  placement = "auto",
  hideCheckmark = false,
  hideTriggerTitle = false,
  footerLabel = "",
  renderHeader,
  renderList,
  renderFooter,
  renderItemTooltip,
  onFooterClick,
  onOpenChange,
  onChange,
}: DropdownSelectProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [innerValues, setInnerValues] = useState<string[]>(values);
  const [place, setPlace] = useState<PanelPlacement | null>(null);
  const [tooltipItem, setTooltipItem] = useState<DropdownSelectItem | null>(null);
  const [tooltipY, setTooltipY] = useState(0);

  const hostRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef(0);
  const isOpenRef = useRef(open ?? innerOpen);
  isOpenRef.current = open ?? innerOpen;

  const isOpen = open ?? innerOpen;
  const selectedItem = useMemo(() => items.find((it) => it.id === value) ?? null, [items, value]);
  const currentValues = multiple ? (values.length > 0 ? values : innerValues) : innerValues;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const label = item.label.toLowerCase();
      const description = item.description?.toLowerCase() ?? "";
      return label.includes(q) || description.includes(q);
    });
  }, [items, query]);
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;

  // 依赖“内容签名”而非数组引用：调用方常用 `items={list.map(...)}` / `values={[]}`，
  // 每次渲染都是新引用，直接放依赖会触发 effect → setState → 渲染的无限循环。
  const itemsKey = useMemo(() => items.map((item) => item.id).join("\u0001"), [items]);
  const valuesKey = useMemo(() => values.join("\u0001"), [values]);

  useEffect(() => {
    setInnerValues((prev) => (sameStringArray(prev, values) ? prev : values));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valuesKey]);

  function cancelPlacementUpdate() {
    if (rafRef.current !== 0) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }

  // 与源 updatePlacement 同式：gap 8、preferred 回退 350、auto 翻面、溢出右对齐、视口钳位、高度回写。
  function updatePlacement() {
    if (!isOpenRef.current) return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    const triggerRect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const pw = panelRect.width || panel.scrollWidth || 0;
    const ph = panelRect.height || panel.scrollHeight || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const gap = 8;
    const viewportPadding = 8;
    const spaceBelow = viewportHeight - triggerRect.bottom - gap;
    const spaceAbove = triggerRect.top - gap;
    const spaceRight = viewportWidth - triggerRect.left - gap;
    const spaceLeft = triggerRect.right - gap;

    const preferredHeight = parseFloat(panelMaxHeight) || 350;

    let nextPlacement: "top" | "bottom" = "bottom";
    if (placement === "top") {
      nextPlacement = "top";
    } else if (placement === "bottom") {
      nextPlacement = "bottom";
    } else {
      const fitBelow = spaceBelow >= preferredHeight;
      const fitAbove = spaceAbove >= preferredHeight;
      if (!fitBelow && (fitAbove || spaceAbove > spaceBelow)) {
        nextPlacement = "top";
      }
    }

    const overflowRight = pw > spaceRight;
    const overflowLeft = pw > spaceLeft;
    let alignment: "left" | "right";
    if (overflowRight && overflowLeft) {
      alignment = "right";
    } else {
      alignment = overflowRight && spaceLeft > spaceRight ? "right" : "left";
    }

    const effectiveHeight = ph || preferredHeight;
    let top: number | null = null;
    let bottom: number | null = null;
    if (nextPlacement === "bottom") {
      const maxTop = viewportHeight - effectiveHeight - viewportPadding;
      let clampedTop = Math.min(triggerRect.bottom + gap, maxTop);
      clampedTop = Math.max(viewportPadding, clampedTop);
      if (effectiveHeight > viewportHeight - viewportPadding * 2) {
        clampedTop = viewportPadding;
      }
      top = clampedTop;
    } else {
      const maxBottom = viewportHeight - effectiveHeight - viewportPadding;
      let clampedBottom = Math.min(viewportHeight - triggerRect.top + gap, maxBottom);
      clampedBottom = Math.max(viewportPadding, clampedBottom);
      if (effectiveHeight > viewportHeight - viewportPadding * 2) {
        clampedBottom = viewportPadding;
      }
      bottom = clampedBottom;
    }

    let left: number | null = null;
    let right: number | null = null;
    if (alignment === "left") {
      left = triggerRect.left;
    } else if (overflowRight && overflowLeft) {
      right = viewportPadding;
    } else {
      right = viewportWidth - triggerRect.right;
    }

    const clampedTopForHeight = nextPlacement === "bottom" ? (top ?? triggerRect.bottom + gap) : viewportPadding;
    const clampedBottomForHeight =
      nextPlacement === "top" ? (bottom ?? viewportHeight - triggerRect.top + gap) : viewportPadding;
    const availableTotal =
      nextPlacement === "top"
        ? viewportHeight - clampedBottomForHeight - viewportPadding
        : viewportHeight - clampedTopForHeight - viewportPadding;
    const listEl = panel.querySelector<HTMLElement>(".dropdown-select__list");
    const chromeHeight = listEl ? Math.max(0, ph - (listEl.getBoundingClientRect().height || 0)) : 0;
    const availableForList = Math.max(80, availableTotal - chromeHeight);
    const maxHeight = Math.max(
      80,
      Math.min(
        Math.floor(availableForList),
        Math.floor(viewportHeight - viewportPadding * 2 - chromeHeight),
        preferredHeight,
      ),
    );

    setPlace({
      placement: nextPlacement,
      alignment,
      top,
      bottom,
      left,
      right,
      maxHeight: `${maxHeight}px`,
      rightEdge: alignment === "left" ? (left ?? 0) + pw : viewportWidth - (right ?? 0),
      leftEdge: alignment === "left" ? (left ?? 0) : viewportWidth - (right ?? 0) - pw,
    });
  }

  function schedulePlacementUpdate() {
    if (!isOpenRef.current) return;
    cancelPlacementUpdate();
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      updatePlacement();
    });
  }

  function setOpen(next: boolean) {
    if (disabled) return;
    if (open === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  }

  function close() {
    cancelPlacementUpdate();
    setTooltipItem(null);
    setOpen(false);
  }

  function selectItem(item: DropdownSelectItem) {
    if (item.disabled || item.readonly) return;
    const nextValues = multiple
      ? currentValues.includes(item.id)
        ? currentValues.filter((v) => v !== item.id)
        : [...currentValues, item.id]
      : [item.id];
    if (multiple && values.length === 0) setInnerValues(nextValues);
    onChange?.({ value: item.id, item, ...(multiple ? { values: nextValues } : {}) });
    if (!multiple) close();
  }

  function moveActive(delta: number) {
    const list = filteredRef.current;
    if (list.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((prev) => {
      const current = prev < 0 ? 0 : prev;
      return (current + delta + list.length) % list.length;
    });
  }

  function handleSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = filteredRef.current[activeIndex] ?? null;
      if (item) selectItem(item);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  function handleFooterClick() {
    onFooterClick?.();
    close();
  }

  // 对标源 updated(open)：打开后 active=选中行（无则 0），搜索框 focus+select，rAF 定位。
  useEffect(() => {
    if (!isOpen) return;
    queueMicrotask(() => {
      if (!isOpenRef.current) return;
      const idx = filteredRef.current.findIndex((item) => item.id === value);
      const next = idx < 0 ? 0 : idx;
      setActiveIndex((prev) => (prev === next ? prev : next));
      searchRef.current?.focus();
      searchRef.current?.select();
      schedulePlacementUpdate();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // 对标源 updated(items/value/values)：active 跟随选中，打开时重定位。
  // 用 itemsKey/valuesKey 做内容签名，避免调用方每次渲染传新数组导致 rAF 定位死循环。
  useEffect(() => {
    queueMicrotask(() => {
      const idx = filteredRef.current.findIndex((item) => item.id === value);
      const next = idx < 0 ? 0 : idx;
      setActiveIndex((prev) => (prev === next ? prev : next));
      if (isOpenRef.current) schedulePlacementUpdate();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, value, valuesKey]);

  // 对标源 close 时 microtask 清 query（仍关闭才清）。
  useEffect(() => {
    if (isOpen) return;
    queueMicrotask(() => {
      if (!isOpenRef.current) setQuery("");
    });
  }, [isOpen]);

  // 对标源 onDocumentPointerDown/onDocumentKeyDown/onWindowResize/onWindowScroll。
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!isOpenRef.current) return;
      const t = e.target as Node | null;
      if (t && (hostRef.current?.contains(t) || panelRef.current?.contains(t))) return;
      close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpenRef.current) {
        e.preventDefault();
        close();
      }
    };
    const onResize = () => schedulePlacementUpdate();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      cancelPlacementUpdate();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 初次定位前面板隐藏占位（量尺寸用，与源 rAF 后定位同效果）。
  useLayoutEffect(() => {
    if (isOpen) schedulePlacementUpdate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, filtered.length]);

  // 对标源 getTriggerDisplay：trim、多选无拼接、只看 value 选中。
  const customLabel = triggerLabel.trim();
  const display =
    customLabel || triggerIcon
      ? { label: customLabel || placeholder, icon: triggerIcon ?? null }
      : showSelectedValue && selectedItem
        ? { label: selectedItem.label, icon: selectedItem.icon ?? null }
        : { label: placeholder, icon: null };
  const hasSelection = selectedItem !== null;

  const headerContent = renderHeader
    ? renderHeader()
    : searchable
      ? (
        <label className="dropdown-select__search">
          <span className="dropdown-select__search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            ref={searchRef}
            className="dropdown-select__search-input"
            type="text"
            value={query}
            placeholder={searchPlaceholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
          />
        </label>
      )
      : null;
  const customListContent = renderList ? renderList() : null;
  const hasVisibleCustomList =
    Boolean(renderList) && customListContent !== null && (customListContent as unknown) !== false;
  const hasFooter = Boolean(renderFooter || footerLabel.trim());
  const isHeaderOnly = Boolean(headerContent) && Boolean(renderList) && !hasVisibleCustomList && !hasFooter;
  const customTooltip =
    tooltipItem && renderItemTooltip
      ? renderItemTooltip(tooltipItem, tooltipY, place?.rightEdge ?? 0, place?.leftEdge)
      : null;

  function defaultList(): ReactNode {
    if (filtered.length === 0) return <div className="dropdown-select__empty">没有匹配的选项</div>;
    const out: ReactNode[] = [];
    let lastGroup: string | undefined;
    let itemIndex = 0;
    for (const item of filtered) {
      if (item.group !== lastGroup) {
        if (lastGroup !== undefined) {
          out.push(<div key={`div-${itemIndex}`} className="dropdown-select__group-divider" />);
        }
        if (item.group) {
          out.push(<div key={`grp-${itemIndex}`} className="dropdown-select__group-header">{item.group}</div>);
        }
        lastGroup = item.group;
      }
      const currentIndex = itemIndex;
      const active = currentIndex === activeIndex && !item.readonly;
      const selected = multiple ? currentValues.includes(item.id) : item.id === value;
      // 带 meta 的行始终占位 check（未选中 opacity 0），保证各行倍率右边缘对齐。
      const showCheck = selected && !hideCheckmark;
      const btn = (
        <button
          key={item.id}
          className={`dropdown-select__item${active ? " dropdown-select__item--active" : ""}${item.readonly ? " dropdown-select__item--readonly" : ""}`}
          type="button"
          role="option"
          aria-selected={selected}
          disabled={item.disabled || item.readonly}
          onMouseEnter={(e) => {
            setActiveIndex(currentIndex);
            if (renderItemTooltip) {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setTooltipItem(item);
              setTooltipY(rect.top);
            } else {
              setTooltipItem(null);
            }
          }}
          onClick={() => selectItem(item)}
        >
          <div className="dropdown-select__item-row">
            {renderDropdownIcon(item.icon, item.label)}
            <span className="dropdown-select__item-label">{item.label}</span>
            {item.meta ? <span className="dropdown-select__item-meta">{item.meta}</span> : null}
            {showCheck || item.meta ? (
              <span
                className="dropdown-select__item-check"
                style={{ opacity: showCheck ? 1 : 0 }}
                aria-hidden={showCheck ? "false" : "true"}
              >
                <CheckIcon />
              </span>
            ) : null}
          </div>
          {item.description ? (
            <div className="dropdown-select__item-description">{item.description}</div>
          ) : null}
        </button>
      );
      out.push(
        renderItemTooltip ? (
          btn
        ) : (
          <Tooltip key={`tip-${item.id}`} maxWidth={320} content={item.description ?? item.label} placement="right">
            {btn}
          </Tooltip>
        ),
      );
      itemIndex++;
    }
    return out;
  }

  return (
    <div ref={hostRef} className={`dropdown-select${fullWidth ? " is-fullwidth" : ""}${variant ? ` dropdown-select--variant-${variant}` : ""}`}>
      <button
        ref={triggerRef}
        className={`dropdown-select__trigger${hasSelection ? " dropdown-select__trigger--selected" : ""}`}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        title={hideTriggerTitle ? undefined : display.label}
        onClick={() => setOpen(!isOpen)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !isOpenRef.current) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {display.icon ? (
          <span className="dropdown-select__trigger-icon" aria-hidden="true">
            {renderDropdownIcon(display.icon, display.label, { hideTitle: hideTriggerTitle })}
          </span>
        ) : null}
        <span className="dropdown-select__trigger-text"> {display.label} </span>
        <span className="dropdown-select__chevron" aria-hidden="true">
          <CaretDownIcon />
        </span>
      </button>

      {isOpen
        ? createPortal(
            <div
              ref={panelRef}
              className={`dropdown-select__panel dropdown-select__panel--${place?.placement ?? "bottom"} dropdown-select__panel--${place?.alignment ?? "left"} dropdown-select__panel--variant-${variant}`}
              style={{
                width: panelWidth,
                ...(panelZIndex != null ? { zIndex: panelZIndex } : {}),
                ...(place
                  ? {
                      ...(place.top !== null ? { top: place.top } : {}),
                      ...(place.bottom !== null ? { bottom: place.bottom } : {}),
                      ...(place.left !== null ? { left: place.left } : {}),
                      ...(place.right !== null ? { right: place.right } : {}),
                    }
                  : { visibility: "hidden" as const }),
              }}
              role="dialog"
              aria-label="下拉选择弹窗"
              onClick={(e) => e.stopPropagation()}
            >
              {headerContent ? (
                <div
                  className="dropdown-select__header"
                  style={{ paddingBottom: isHeaderOnly ? 8 : 0 }}
                >
                  {headerContent}
                </div>
              ) : null}
              {renderList ? (
                hasVisibleCustomList ? (
                  <div className="dropdown-select__custom-list">{customListContent}</div>
                ) : null
              ) : (
                <div
                  className="dropdown-select__list"
                  role="listbox"
                  aria-label="选项列表"
                  style={{ maxHeight: place?.maxHeight ?? panelMaxHeight }}
                  onMouseLeave={() => {
                    setActiveIndex(-1);
                    setTooltipItem(null);
                  }}
                >
                  {defaultList()}
                </div>
              )}
              {hasFooter ? (
                <div className="dropdown-select__footer">
                  {renderFooter ? (
                    renderFooter()
                  ) : (
                    <button
                      className="dropdown-select__footer-button"
                      type="button"
                      onClick={handleFooterClick}
                    >
                      <span className="dropdown-select__footer-icon" aria-hidden="true">
                        <FolderIcon />
                      </span>
                      <span className="dropdown-select__footer-label">{footerLabel}</span>
                    </button>
                  )}
                </div>
              ) : null}
              {customTooltip ? (
                <div className="dropdown-select__item-tooltip" style={{ top: Math.max(8, tooltipY) }}>
                  {customTooltip}
                </div>
              ) : null}
            </div>,
            getSharedPanelContainer(),
          )
        : null}
    </div>
  );
}
