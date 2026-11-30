// Home 右下角 banner 轮播（对标源 `ui/src/ui/views/home/banner/home-banner.ts`，React 重写）。
// 行为原样：纯图片、4s 自动轮播、hover/隐藏暂停、指示器切换后 5s 恢复、
// 左右拖拽 >40px 翻页（首/末张阻尼）、方向键切换、单张隐藏指示器。
// 展示层 React，类名/DOM 与源一致以复用 home-banner.css。

import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

export interface HomeBannerItem {
  /** 唯一标识（指示器 aria 用） */
  id: string;
  /** 图片地址（纯图模式） */
  imageUrl: string;
  /** 无障碍 alt */
  alt?: string;
  /** 点击跳转（可选） */
  href?: string;
  /** 点击回调（优先级最高） */
  onClick?: () => void;
  /** 兼容源字段：配合 menuCode 时作为终端新页签标题 */
  titleMain?: string;
  /** 兼容源字段：UCF 功能编码 */
  menuCode?: string;
}

const DRAG_THRESHOLD_PX = 40;
const DRAG_RESISTANCE_FACTOR = 0.35;
const BANNER_AUTOPLAY_MS = 4000;
const BANNER_RESUME_MS = 5000;

function clampIndex(index: number, length: number): number {
  if (length === 0) return 0;
  return ((index % length) + length) % length;
}

function isClickable(item: HomeBannerItem): boolean {
  return Boolean(item.onClick || item.href || item.menuCode?.trim());
}

export function HomeBanner({
  items,
  intervalMs = BANNER_AUTOPLAY_MS,
}: {
  items: readonly HomeBannerItem[];
  intervalMs?: number;
}) {
  const [index, setIndex] = useState(0);
  const [animate, setAnimate] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [pausedHover, setPausedHover] = useState(false);
  const [docHidden, setDocHidden] = useState(() =>
    typeof document === "undefined" ? false : document.hidden,
  );
  const [cooldown, setCooldown] = useState(false);

  const dragStartX = useRef<number | null>(null);
  const pointerId = useRef<number | null>(null);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const length = items.length;
  const activeIndex = clampIndex(index, length);
  const isSingle = length === 1;

  const startCooldown = useCallback(() => {
    setCooldown(true);
    if (cooldownTimer.current !== null) clearTimeout(cooldownTimer.current);
    cooldownTimer.current = setTimeout(() => {
      cooldownTimer.current = null;
      setCooldown(false);
    }, BANNER_RESUME_MS);
  }, []);

  const goTo = useCallback(
    (next: number, withAnimate = true) => {
      if (length <= 1) return;
      setAnimate(withAnimate);
      setIndex(clampIndex(next, length));
    },
    [length],
  );

  // 自动轮播：hover / 页面隐藏 / 手动操作冷却期内暂停。
  useEffect(() => {
    if (length <= 1 || pausedHover || docHidden || cooldown) return;
    const timer = setInterval(() => {
      setAnimate(true);
      setIndex((i) => (i + 1) % length);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [length, pausedHover, docHidden, cooldown, intervalMs]);

  useEffect(() => {
    if (cooldownTimer.current !== null) clearTimeout(cooldownTimer.current);
    return () => {
      if (cooldownTimer.current !== null) clearTimeout(cooldownTimer.current);
    };
  }, []);

  useEffect(() => {
    const onVisibility = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    setIndex((i) => clampIndex(i, length));
  }, [length]);

  /** 点击当前 slide：onClick > href（menuCode 终端能力已下线，忽略）。 */
  const handleSlideClick = useCallback(
    (item: HomeBannerItem | undefined) => {
      if (!item) return;
      if (item.onClick) {
        item.onClick();
        return;
      }
      if (item.href) {
        window.open(item.href, "_blank", "noopener,noreferrer");
        return;
      }
      const _code = item.menuCode?.trim();
      if (_code) return;
    },
    [],
  );

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (length <= 1) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragStartX.current = event.clientX;
    pointerId.current = event.pointerId;
    setDragging(true);
    setAnimate(false);
    setDragOffset(0);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging || dragStartX.current === null) return;
    if (pointerId.current !== null && event.pointerId !== pointerId.current) return;
    const delta = event.clientX - dragStartX.current;
    // 边缘阻尼：首张右滑 / 末张左滑时增阻
    const atEdge =
      (activeIndex === 0 && delta > 0) ||
      (activeIndex === length - 1 && delta < 0);
    setDragOffset(atEdge ? delta * DRAG_RESISTANCE_FACTOR : delta);
  }

  function finishPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (pointerId.current !== null && event.pointerId !== pointerId.current) return;
    const delta = dragOffset;
    const hadSlide = Math.abs(delta) > DRAG_THRESHOLD_PX;
    setDragging(false);
    setAnimate(true);
    dragStartX.current = null;
    pointerId.current = null;
    if (hadSlide) {
      goTo(delta < 0 ? activeIndex + 1 : activeIndex - 1, true);
      startCooldown();
    } else {
      handleSlideClick(items[activeIndex]);
    }
    setDragOffset(0);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
  }

  function handlePointerCancel() {
    if (!dragging) return;
    setDragging(false);
    setAnimate(true);
    setDragOffset(0);
    dragStartX.current = null;
    pointerId.current = null;
  }

  function handleDotClick(dotIndex: number) {
    if (dotIndex === activeIndex) return;
    setDragOffset(0);
    setDragging(false);
    goTo(dotIndex, true);
    startCooldown();
  }

  if (length === 0) {
    return (
      <div className="home-banner home-banner--empty" role="region" aria-label="Banner">
        暂无内容
      </div>
    );
  }

  const baseTranslatePct = -activeIndex * 100;
  const trackStyle: CSSProperties = {
    transform: `translateX(${baseTranslatePct}%) translateX(${dragOffset}px)`,
  };

  return (
    <div
      className={`home-banner${isSingle ? " home-banner--single" : ""}${dragging ? " home-banner--dragging" : ""}`}
      role="region"
      aria-roledescription="carousel"
      aria-label="Banner 轮播"
      tabIndex={0}
      onKeyDown={(event) => {
        if (length <= 1) return;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          goTo(activeIndex - 1);
          startCooldown();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          goTo(activeIndex + 1);
          startCooldown();
        }
      }}
      onMouseEnter={() => setPausedHover(true)}
      onMouseLeave={() => setPausedHover(false)}
    >
      <div
        className="home-banner__viewport"
        style={{ touchAction: "pan-y" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={(event) => {
          if (dragging) finishPointer(event);
        }}
      >
        <div
          className={`home-banner__track${animate && !dragging ? " home-banner__track--animate" : ""}`}
          style={trackStyle}
        >
          {items.map((item) => (
            <div
              key={item.id}
              className={`home-banner__slide${isClickable(item) ? " home-banner__slide--clickable" : ""}`}
              role="group"
              aria-roledescription="slide"
              aria-label={item.alt ?? `Banner ${item.id}`}
            >
              <img
                className="home-banner__image"
                src={item.imageUrl}
                alt={item.alt ?? ""}
                loading="lazy"
                decoding="async"
                draggable={false}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="home-banner__dots" role="tablist" aria-label="轮播指示器">
        {items.map((item, dotIndex) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            className={`home-banner__dot${dotIndex === activeIndex ? " home-banner__dot--active" : ""}`}
            aria-selected={dotIndex === activeIndex ? "true" : "false"}
            aria-label={`第 ${dotIndex + 1} 张，共 ${length} 张`}
            onClick={() => handleDotClick(dotIndex)}
          />
        ))}
      </div>
    </div>
  );
}
