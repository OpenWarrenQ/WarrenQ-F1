// 效率工具管理弹窗（对标源 `ui/src/ui/views/home/tools/home-tools-manage.ts`，React 重写）。
// 左：可选工具（搜索 + 按分类折叠 + 多选，最多 12）；右：已选工具（排序/移除/换图标）。
// 差异：源 UCF NavigateMenus 三级树未接入，使用静态全量池按一级分类分组；
// 展示层复用 `ui-modal`（shared/ui-kit/Modal），行内拖拽改为指针事件实时重排。

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Modal } from "../../../shared/ui-kit/Modal";
import {
  ALL_EFFICIENCY_TOOLS,
  EFFICIENCY_TOOL_MAX,
  type EfficiencyTool,
} from "../homeToolsData";
import { EFFICIENCY_ICON_KEYS, EfficiencyIcon } from "./EfficiencyIcon";

const ARROW_UP_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 3V14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    <path
      d="M4 6L7.71715 2.28284C7.87336 2.12663 8.12663 2.12663 8.28284 2.28284L12 6"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const ARROW_DOWN_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 13V2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    <path
      d="M4 10L7.71715 13.7172C7.87336 13.8734 8.12663 13.8734 8.28284 13.7172L12 10"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const DRAG_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M5.46641 13.9316C5.24541 13.9316 5.06641 13.7526 5.06641 13.5316V12.4656C5.06641 12.2446 5.24541 12.0656 5.46641 12.0656H6.53241C6.63849 12.0656 6.74023 12.1078 6.81525 12.1828C6.89026 12.2578 6.93241 12.3596 6.93241 12.4656V13.5316C6.93241 13.6377 6.89026 13.7395 6.81525 13.8145C6.74023 13.8895 6.63849 13.9316 6.53241 13.9316H5.46641ZM5.46641 8.93164C5.24541 8.93164 5.06641 8.75264 5.06641 8.53164V7.46564C5.06641 7.24464 5.24541 7.06564 5.46641 7.06564H6.53241C6.63849 7.06564 6.74023 7.10778 6.81525 7.1828C6.89026 7.25781 6.93241 7.35955 6.93241 7.46564V8.53164C6.93241 8.63773 6.89026 8.73947 6.81525 8.81448C6.74023 8.8895 6.63849 8.93164 6.53241 8.93164H5.46641ZM5.46641 3.93164C5.24541 3.93164 5.06641 3.75264 5.06641 3.53164V2.46564C5.06641 2.35955 5.10855 2.25781 5.18356 2.1828C5.25858 2.10778 5.36032 2.06564 5.46641 2.06564H6.53241C6.63849 2.06564 6.74023 2.10778 6.81525 2.1828C6.89026 2.25781 6.93241 2.35955 6.93241 2.46564V3.53164C6.93241 3.63773 6.89026 3.73947 6.81525 3.81448C6.74023 3.8895 6.63849 3.93164 6.53241 3.93164H5.46641ZM9.46641 13.9316C9.24541 13.9316 9.06641 13.7526 9.06641 13.5316V12.4656C9.06641 12.2446 9.24541 12.0656 9.46641 12.0656H10.5324C10.6385 12.0656 10.7402 12.1078 10.8152 12.1828C10.8903 12.2578 10.9324 12.3596 10.9324 12.4656V13.5316C10.9324 13.6377 10.8903 13.7395 10.8152 13.8145C10.7402 13.8895 10.6385 13.9316 10.5324 13.9316H9.46641ZM9.46641 8.93164C9.24541 8.93164 9.06641 8.75264 9.06641 8.53164V7.46564C9.06641 7.24464 9.24541 7.06564 9.46641 7.06564H10.5324C10.6385 7.06564 10.7402 7.10778 10.8152 7.1828C10.8903 7.25781 10.9324 7.35955 10.9324 7.46564V8.53164C10.9324 8.63773 10.8903 8.73947 10.8152 8.81448C10.7402 8.8895 10.6385 8.93164 10.5324 8.93164H9.46641ZM9.46641 3.93164C9.24541 3.93164 9.06641 3.75264 9.06641 3.53164V2.46564C9.06641 2.35955 9.10855 2.25781 9.18356 2.1828C9.25858 2.10778 9.36032 2.06564 9.46641 2.06564H10.5324C10.6385 2.06564 10.7402 2.10778 10.8152 2.1828C10.8903 2.25781 10.9324 2.35955 10.9324 2.46564V3.53164C10.9324 3.63773 10.8903 3.73947 10.8152 3.81448C10.7402 3.8895 10.6385 3.93164 10.5324 3.93164H9.46641Z"
      fill="currentColor"
    />
  </svg>
);

const CARET_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M10.9 5H5.1C4.3 5 3.8 6 4.4 6.6L7.2 10.1C7.6 10.6 8.4 10.6 8.8 10.1L11.6 6.6C12.2 6 11.7 5 10.9 5Z" />
  </svg>
);

const SEARCH_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M7.6 12.3A4.7 4.7 0 1 0 7.6 2.9a4.7 4.7 0 0 0 0 9.4Z" stroke="#8E9091" strokeWidth="1.2" />
    <path d="M11 11L13.2 13.2" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);

interface IconPickerState {
  index: number;
  rect: DOMRect;
}

export function HomeToolsManage({
  open,
  tools,
  allTools = ALL_EFFICIENCY_TOOLS,
  onClose,
  onSave,
}: {
  open: boolean;
  tools: readonly EfficiencyTool[];
  allTools?: readonly EfficiencyTool[];
  onClose: () => void;
  onSave: (tools: EfficiencyTool[]) => void;
}) {
  const [draft, setDraft] = useState<EfficiencyTool[]>([]);
  const [search, setSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [iconPicker, setIconPicker] = useState<IconPickerState | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);

  const iconPanelRef = useRef<HTMLDivElement | null>(null);
  const draggingIndexRef = useRef<number | null>(null);

  // 打开时重置草稿（源 willUpdate open 分支）。
  useEffect(() => {
    if (!open) return;
    setDraft([...tools]);
    setSearch("");
    setCollapsedGroups(new Set());
    setIconPicker(null);
    setDraggingIndex(null);
    draggingIndexRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 图标面板外部点击关闭。
  useEffect(() => {
    if (!open || iconPicker === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (iconPanelRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.(`[data-icon-trigger="${iconPicker.index}"]`)) return;
      setIconPicker(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, iconPicker]);

  // 滚动/缩放时重新锚定图标面板（源 updated 里同步 rect 的等价实现）。
  useEffect(() => {
    if (!open || iconPicker === null) return;
    const index = iconPicker.index;
    const sync = () => {
      const trigger = document.querySelector(
        `[data-icon-trigger="${index}"]`,
      ) as HTMLElement | null;
      if (!trigger) return;
      setIconPicker((prev) =>
        prev && prev.index === index
          ? { index, rect: trigger.getBoundingClientRect() }
          : prev,
      );
    };
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
    };
  }, [open, iconPicker]);

  const selectedIds = new Set(draft.map((t) => t.id));
  const categories = [...new Set(allTools.map((t) => t.category))].sort();
  const query = search.trim().toLowerCase();
  const filtered = query
    ? allTools.filter(
        (t) =>
          t.label.toLowerCase().includes(query) ||
          t.category.toLowerCase().includes(query),
      )
    : allTools;

  function toggleGroup(category: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  function toggleTool(tool: EfficiencyTool, checked: boolean) {
    setDraft((prev) => {
      if (checked) {
        if (prev.length >= EFFICIENCY_TOOL_MAX || prev.some((t) => t.id === tool.id)) {
          return prev;
        }
        return [...prev, tool];
      }
      return prev.filter((t) => t.id !== tool.id);
    });
  }

  function removeAt(index: number) {
    setDraft((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
    if (iconPicker?.index === index) setIconPicker(null);
  }

  function move(index: number, delta: number) {
    setDraft((prev) => {
      const next = index + delta;
      if (next < 0 || next >= prev.length) return prev;
      const arr = [...prev];
      const [item] = arr.splice(index, 1);
      if (!item) return prev;
      arr.splice(next, 0, item);
      return arr;
    });
  }

  function pickIcon(index: number, iconKey: EfficiencyTool["iconKey"]) {
    setDraft((prev) => prev.map((t, i) => (i === index ? { ...t, iconKey } : t)));
    setIconPicker(null);
  }

  function openIconPicker(index: number, trigger: HTMLElement) {
    if (iconPicker?.index === index) {
      setIconPicker(null);
      return;
    }
    setIconPicker({ index, rect: trigger.getBoundingClientRect() });
  }

  function startDrag(index: number, event: ReactPointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    draggingIndexRef.current = index;
    setDraggingIndex(index);
    setIconPicker(null);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
  }

  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const from = draggingIndexRef.current;
    if (from === null) return;
    const rowEl = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest?.("[data-tool-row]") as HTMLElement | null;
    if (!rowEl) return;
    const raw = rowEl.dataset.toolRow;
    const to = raw === undefined ? NaN : Number(raw);
    if (!Number.isInteger(to) || to === from || to < 0) return;
    setDraft((prev) => {
      if (to >= prev.length) return prev;
      const arr = [...prev];
      const [item] = arr.splice(from, 1);
      if (!item) return prev;
      arr.splice(to, 0, item);
      return arr;
    });
    draggingIndexRef.current = to;
    setDraggingIndex(to);
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    if (draggingIndexRef.current === null) return;
    draggingIndexRef.current = null;
    setDraggingIndex(null);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
  }

  function handleConfirm() {
    onSave([...draft]);
  }

  function renderIconPanel() {
    if (!iconPicker) return null;
    const panelWidth = 8 * 32 + 7 * 8 + 32;
    const panelHeight = 3 * 32 + 2 * 8 + 32;
    let top = iconPicker.rect.bottom + 8;
    if (top + panelHeight > window.innerHeight - 8) {
      top = iconPicker.rect.top - panelHeight - 8;
    }
    let left = iconPicker.rect.right - panelWidth;
    left = Math.max(8, Math.min(left, window.innerWidth - panelWidth - 8));
    const row = draft[iconPicker.index];
    if (!row) return null;
    return createPortal(
      <div
        ref={iconPanelRef}
        className="home-tools-manage__icon-panel"
        style={{ left, top }}
        onClick={(event) => event.stopPropagation()}
      >
        {EFFICIENCY_ICON_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={`home-tools-manage__icon-cell${key === row.iconKey ? " home-tools-manage__icon-cell--selected" : ""}`}
            onClick={() => pickIcon(iconPicker.index, key)}
          >
            <EfficiencyIcon iconKey={key} size={24} />
          </button>
        ))}
      </div>,
      document.body,
    );
  }

  return (
    <>
      <Modal
        open={open}
        mode="info"
        title="效率工具管理"
        confirmText="确定"
        cancelText="取消"
        width="720px"
        confirmDisabled={draft.length > EFFICIENCY_TOOL_MAX}
        onConfirm={handleConfirm}
        onCancel={onClose}
      >
        <div className="home-tools-manage__content">
          <div className="home-tools-manage__body">
            <div className="home-tools-manage__left">
              <div className="home-tools-manage__left-head">
                <span className="home-tools-manage__left-title">可选工具</span>
              </div>
              <label className="home-tools-manage__search">
                {SEARCH_ICON}
                <input
                  type="text"
                  name="efficiency-tool-search"
                  aria-label="搜索功能名称"
                  placeholder="搜索功能名称"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <div className="home-tools-manage__left-list">
                {categories.map((category) => {
                  const leaves = filtered.filter((t) => t.category === category);
                  if (leaves.length === 0) return null;
                  const collapsed = collapsedGroups.has(category);
                  return (
                    <div key={category} className="home-tools-manage__group">
                      <div
                        className="home-tools-manage__group-head"
                        onClick={() => toggleGroup(category)}
                      >
                        <span
                          className={`home-tools-manage__caret${collapsed ? " home-tools-manage__caret--collapsed" : ""}`}
                          aria-hidden="true"
                        >
                          {CARET_ICON}
                        </span>
                        <span className="home-tools-manage__group-label">{category}</span>
                      </div>
                      {!collapsed &&
                        leaves.map((tool) => (
                          <label key={tool.id} className="home-tools-manage__leaf">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(tool.id)}
                              disabled={
                                !selectedIds.has(tool.id) &&
                                draft.length >= EFFICIENCY_TOOL_MAX
                              }
                              onChange={(event) => toggleTool(tool, event.target.checked)}
                            />
                            <span className="home-tools-manage__leaf-label">{tool.label}</span>
                          </label>
                        ))}
                    </div>
                  );
                })}
                {filtered.length === 0 && (
                  <div className="home-tools-manage__empty">无匹配功能</div>
                )}
              </div>
            </div>

            <div className="home-tools-manage__right">
              <div className="home-tools-manage__right-head">
                <span className="home-tools-manage__right-title">已选工具</span>
                <span className="home-tools-manage__right-hint">
                  最多可选{EFFICIENCY_TOOL_MAX}个工具
                </span>
              </div>
              <div className="home-tools-manage__right-list">
                {draft.length === 0 && (
                  <div className="home-tools-manage__empty">请选择工具</div>
                )}
                {draft.map((tool, index) => (
                  <div
                    key={tool.id}
                    className={`home-tools-manage__row${draggingIndex === index ? " home-tools-manage__row--dragging" : ""}`}
                    data-tool-row={index}
                  >
                    <span className="home-tools-manage__row-name">{tool.label}</span>
                    <button
                      type="button"
                      className="home-tools-manage__icon-select"
                      data-icon-trigger={index}
                      aria-label="选择图标"
                      onClick={(event) => openIconPicker(index, event.currentTarget)}
                    >
                      <span>
                        <EfficiencyIcon iconKey={tool.iconKey} size={24} />
                      </span>
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                        <path d="M6 8L2 4h8z" />
                      </svg>
                    </button>
                    <span className="home-tools-manage__actions">
                      <span
                        className={`home-tools-manage__action-text ${
                          draft.length <= 1
                            ? "home-tools-manage__action-text--remove-disabled"
                            : "home-tools-manage__action-text--remove"
                        }`}
                        onClick={() => removeAt(index)}
                      >
                        移除
                      </span>
                      <button
                        type="button"
                        className="home-tools-manage__icon-btn"
                        aria-label="上移"
                        title="上移"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        {ARROW_UP_ICON}
                      </button>
                      <button
                        type="button"
                        className="home-tools-manage__icon-btn"
                        aria-label="下移"
                        title="下移"
                        disabled={index === draft.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        {ARROW_DOWN_ICON}
                      </button>
                      <button
                        type="button"
                        className="home-tools-manage__icon-btn home-tools-manage__icon-btn--drag"
                        aria-label="拖拽移动"
                        title="点击拖拽移动"
                        onPointerDown={(event) => startDrag(index, event)}
                        onPointerMove={moveDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                      >
                        {DRAG_ICON}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Modal>
      {renderIconPanel()}
    </>
  );
}
