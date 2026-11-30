// 悬浮提示（融合源 `tooltip-popup` + `lit-tooltip` 去 lit 化 React 重写）。
// 定位与源逐项对齐：`@floating-ui/dom` 的 computePosition + autoUpdate，
// 中间件 [offset, shift, flip]（对标 tooltip-popup；lit-tooltip 无 flip，
// 此处取并集，placement 仍只支持 top/bottom/left/right 四向）。
// 行为语义原样：hover 触发、allowHover 时面板可悬停（100ms 延迟关闭）、
// dark 深色小字版、offset/placement/width/maxWidth、body portal 承载。

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  content: ReactNode;
  placement?: TooltipPlacement;
  width?: number;
  maxWidth?: number;
  height?: number;
  maxHeight?: number;
  allowHover?: boolean;
  dark?: boolean;
  offset?: number;
  triggerStyle?: CSSProperties;
  children: ReactNode;
}

export function Tooltip({
  content,
  placement = "bottom",
  width,
  maxWidth = 300,
  height,
  maxHeight,
  allowHover = false,
  dark = false,
  offset: offsetPx = 8,
  triggerStyle,
  children,
}: TooltipProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);

  function clearTimer() {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }

  function teardown() {
    clearTimer();
    cleanupRef.current?.();
    cleanupRef.current = null;
  }

  useEffect(() => () => teardown(), []);

  // 面板挂载后启动 autoUpdate（对标源 _createPanel 内逻辑）。
  useEffect(() => {
    if (!visible) {
      setReady(false);
      return;
    }
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    setReady(false);
    cleanupRef.current = autoUpdate(trigger, panel, () => {
      void computePosition(trigger, panel, {
        placement,
        middleware: [offset(offsetPx), shift(), flip()],
      }).then(({ x, y }) => {
        panel.style.left = `${x}px`;
        panel.style.top = `${y}px`;
        setReady(true);
      });
    });
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [visible, placement, offsetPx, content]);

  function show() {
    clearTimer();
    setVisible(true);
  }

  function hide() {
    teardown();
    setVisible(false);
  }

  function hideSoon() {
    if (allowHover) {
      clearTimer();
      hideTimer.current = window.setTimeout(hide, 100);
    } else {
      hide();
    }
  }

  return (
    <>
      <div
        ref={triggerRef}
        className="tooltip-popup-trigger"
        style={triggerStyle}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
      >
        {children}
      </div>
      {visible
        ? createPortal(
            <div
              ref={panelRef}
              className={`tooltip-popup-panel${dark ? " is-dark" : ""}`}
              style={{
                opacity: ready ? 1 : 0,
                ...(width ? { width } : {}),
                ...(maxWidth ? { maxWidth } : {}),
                ...(height ? { height } : {}),
                ...(maxHeight ? { maxHeight, overflow: "auto" } : {}),
              }}
              onMouseEnter={() => {
                if (allowHover) clearTimer();
              }}
              onMouseLeave={() => {
                if (allowHover) hide();
              }}
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
