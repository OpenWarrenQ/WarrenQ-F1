// 弹窗（源 `ui-modal` 去 lit 化 React 重写）。
// 语义原样：open 驱动 180ms 开/关动画（mounted/closing 两态）、overlay mousedown 关闭、
// content 停止冒泡、rename 模式输入框+清空按钮、confirm 模式警示图标、footer 确认/取消、
// confirm 事件带 `{ value }`、closeOnConfirm、关闭后派发 onClose。
// 另提供 `showConfirmModal` 命令式 помощник（对标源同名函数，ReactDOM 动态挂载）。

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createRoot } from "react-dom/client";

export type ModalMode = "confirm" | "rename" | "info";

export interface ModalProps {
  open: boolean;
  mode?: ModalMode;
  title?: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  width?: string;
  showCloseButton?: boolean;
  showCancelButton?: boolean;
  confirmDisabled?: boolean;
  closeOnConfirm?: boolean;
  inputValue?: string;
  inputPlaceholder?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  footer?: ReactNode;
  onConfirm?: (value?: string) => void;
  onCancel?: () => void;
  onClose?: () => void;
}

export function Modal({
  open,
  mode = "info",
  title = "",
  message = "",
  confirmText = "确定",
  cancelText = "取消",
  width = "480px",
  showCloseButton = true,
  showCancelButton = true,
  confirmDisabled = false,
  closeOnConfirm = true,
  inputValue = "",
  inputPlaceholder = "",
  className = "",
  style,
  children,
  footer,
  onConfirm,
  onCancel,
  onClose,
}: ModalProps) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [input, setInput] = useState(inputValue);
  const timer = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (inputValue !== undefined) setInput(inputValue);
  }, [inputValue]);

  useEffect(() => {
    if (open) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      setClosing(true);
      timer.current = window.setTimeout(() => {
        setMounted(false);
        setClosing(false);
        timer.current = null;
        onCloseRef.current?.();
      }, 180);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  // Esc 关闭（源无此行为，React 侧补齐无害；如需禁用可不传 onCancel）。
  useEffect(() => {
    if (!mounted || closing) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel?.();
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [mounted, closing, onCancel]);

  if (!mounted && !open) return null;

  function handleClose() {
    onCancel?.();
  }

  function handleConfirm() {
    onConfirm?.(input);
    if (closeOnConfirm) onCancel?.();
  }

  const hasCancel = showCancelButton && cancelText.trim().length > 0;
  const hasConfirm = confirmText.trim().length > 0;

  return (
    <div
      className={`modal-overlay${closing ? " modal-overlay--closing" : " modal-overlay--opening"}`}
      onMouseDown={handleClose}
    >
      <div
        className={`modal-container${closing ? " modal-container--closing" : " modal-container--opening"}${className ? ` ${className}` : ""}`}
        style={{ "--modal-width": width, ...style } as CSSProperties}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {mode === "confirm" ? null : title || showCloseButton ? (
          <div className="modal-header">
            {title ? <h3 className="modal-title">{title}</h3> : <span />}
            {showCloseButton ? (
              <button className="modal-close-btn" onClick={handleClose} aria-label="关闭">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M12 4L4 12M4 4l8 8"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}
          </div>
        ) : null}

        {mode === "rename" ? (
          <div className="modal-content">
            <div className="modal-input-wrapper">
              <input
                type="text"
                className="modal-input"
                value={input}
                placeholder={inputPlaceholder}
                onChange={(e) => setInput(e.target.value)}
              />
              {input ? (
                <button
                  className="modal-input-clear"
                  onClick={() => setInput("")}
                  aria-label="清除"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z"
                      fill="currentColor"
                    />
                    <path d="M10.5 5.5L5.5 10.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                    <path d="M5.5 5.5L10.5 10.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                  </svg>
                </button>
              ) : null}
            </div>
          </div>
        ) : mode === "confirm" ? (
          <div className="modal-content">
            <div className="modal-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="10" fill="#FFA100" />
                <path d="M12 13V8" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
                <circle cx="12" cy="16.5" r="1.25" fill="white" />
              </svg>
            </div>
            <div className="modal-message">
              <p className="modal-message-title">{title}</p>
              <p className="modal-message-text">{message}</p>
            </div>
          </div>
        ) : (
          <div className="modal-content">{children}</div>
        )}

        <div className="modal-footer">
          {footer ?? (
            <>
              {hasCancel ? (
                <button className="modal-btn modal-btn--secondary" onClick={handleClose}>
                  {cancelText}
                </button>
              ) : null}
              {hasConfirm ? (
                <button
                  className={`modal-btn ${mode === "confirm" ? "modal-btn--danger" : "modal-btn--primary"}`}
                  disabled={confirmDisabled}
                  onClick={handleConfirm}
                >
                  {confirmText}
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export interface ShowConfirmModalOptions {
  mode?: ModalMode;
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  inputValue?: string;
  inputPlaceholder?: string;
  showCloseButton?: boolean;
  showCancelButton?: boolean;
  width?: string;
  closeOnConfirm?: boolean;
  onConfirm: (value?: string) => void | Promise<void | boolean>;
  onCancel?: () => void;
  onClose?: () => void;
}

/** 命令式确认弹窗（对标源 `showConfirmModal`）：挂载到 body，确认/关闭后自动清理 DOM。 */
export function showConfirmModal(options: ShowConfirmModalOptions): () => void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const mode = options.mode ?? "confirm";

  const cleanup = () => {
    root.unmount();
    host.remove();
  };

  root.render(
    <Modal
      open
      mode={mode}
      title={options.title}
      message={options.message}
      confirmText={options.confirmText ?? (mode === "confirm" ? "删除" : "确定")}
      cancelText={options.cancelText ?? "取消"}
      showCloseButton={options.showCloseButton ?? mode !== "confirm"}
      showCancelButton={options.showCancelButton ?? true}
      closeOnConfirm={options.closeOnConfirm ?? true}
      inputValue={options.inputValue}
      inputPlaceholder={options.inputPlaceholder}
      width={options.width}
      onConfirm={async (value) => {
        const result = await options.onConfirm(value);
        if (result) {
          cleanup();
          options.onClose?.();
        }
      }}
      onCancel={() => {
        options.onCancel?.();
        cleanup();
        options.onClose?.();
      }}
    />,
  );

  return cleanup;
}
