// Home 示例轮播（release home-examples.ts + home-examples-questions.ts 原样 React 版）。
// 结构/类名/交互一致：首 Tag 132×52 图 + 7 场景卡（选中蓝描边）+ 推荐问题横滑（箭头/渐变遮罩）。
// 点击问题：填入输入框（不直接发送），由 onQuestionSelect 交宿主写入。
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_EXAMPLES_CONFIG,
  SCENE_GROUPS,
  type SceneGroupKey,
} from "./examples-data";
import { getSceneGroupKeyForDate, pickRandomQuestions } from "./examples-time";
import { isTradingDay } from "../../entities/tradingDay/api";
import { formatEast8Date, isEast8WeekdayTradingDay } from "./east8";

const ORDER: SceneGroupKey[] = [
  "pre",
  "intraday-morning",
  "intraday-noon",
  "intraday-afternoon",
  "post",
  "evening",
  "closed",
];

function RightArrow() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M3.431 10.817C3.255 10.642 3.255 10.357 3.431 10.181L7.613 5.999L3.431 1.817C3.255 1.642 3.255 1.357 3.431 1.181C3.607 1.005 3.892 1.005 4.067 1.181L8.567 5.681C8.652 5.765 8.699 5.88 8.699 5.999C8.699 6.119 8.652 6.233 8.567 6.317L4.067 10.817C3.892 10.993 3.607 10.993 3.431 10.817Z"
        fill="#4D4E4F"
      />
    </svg>
  );
}

function LeftArrow() {
  return (
    <span style={{ transform: "rotate(180deg)", display: "inline-flex" }}>
      <RightArrow />
    </span>
  );
}

function Questions({
  questions,
  onSelect,
}: {
  questions: readonly string[];
  onSelect: (text: string) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = () => {
      const overflow = el.scrollWidth > el.clientWidth + 1;
      setCanLeft(overflow && el.scrollLeft > 1);
      setCanRight(overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const raf = requestAnimationFrame(update);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (el) el.scrollLeft = 0;
  }, [questions]);

  if (questions.length === 0) return null;

  const scrollBy = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(220, el.clientWidth * 0.55), behavior: "smooth" });
  };

  return (
    <div className="home-examples__q">
      {canLeft && (
        <button
          type="button"
          className="home-examples__q-arrow"
          aria-label="向左滚动"
          onClick={() => scrollBy(-1)}
        >
          <LeftArrow />
        </button>
      )}
      <div className="home-examples__q-track" role="list" ref={trackRef}>
        {questions.map((q) => (
          <button
            key={q}
            type="button"
            className="home-examples__q-card"
            role="listitem"
            title={q}
            onClick={() => onSelect(q)}
          >
            <span className="home-examples__q-text">{q} →</span>
          </button>
        ))}
      </div>
      {canRight && <div className="home-examples__q-fade" aria-hidden="true" />}
      {canRight && (
        <button
          type="button"
          className="home-examples__q-arrow"
          aria-label="向右滚动"
          onClick={() => scrollBy(1)}
        >
          <RightArrow />
        </button>
      )}
    </div>
  );
}

export function HomeExamples({
  onQuestionSelect,
  carouselIntervalMs = DEFAULT_EXAMPLES_CONFIG.carouselIntervalMs,
  carouselResumeMs = DEFAULT_EXAMPLES_CONFIG.carouselResumeMs,
}: {
  onQuestionSelect: (text: string) => void;
  carouselIntervalMs?: number;
  carouselResumeMs?: number;
}) {
  const [groupKey, setGroupKey] = useState<SceneGroupKey>(() =>
    getSceneGroupKeyForDate(new Date()),
  );
  const [activeScene, setActiveScene] = useState(0);
  const [displayQuestions, setDisplayQuestions] = useState<string[]>([]);
  // null: 未决，false: 休市，true: 交易日
  const [tradingDayOk, setTradingDayOk] = useState<boolean | null>(null);

  const rowRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const carouselTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const groupCheckTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const tradingDayDate = useRef<string | null>(null);
  const pausedByBlur = useRef(false);
  const pausedByHover = useRef(false);
  const stateRef = useRef({ groupKey, activeScene, tradingDayOk });
  stateRef.current = { groupKey, activeScene, tradingDayOk };

  const isLocalhost = (() => {
    try {
      return window.location.hostname === "localhost";
    } catch {
      return false;
    }
  })();

  const group =
    (tradingDayOk === false
      ? SCENE_GROUPS.find((g) => g.key === "closed")
      : SCENE_GROUPS.find((g) => g.key === groupKey)) ?? SCENE_GROUPS[0]!;

  const recompute = (gk: SceneGroupKey, idx: number, closed: boolean | null) => {
    const g =
      (closed === false
        ? SCENE_GROUPS.find((x) => x.key === "closed")
        : SCENE_GROUPS.find((x) => x.key === gk)) ?? SCENE_GROUPS[0]!;
    const scene = g.scenes[idx];
    if (!scene || scene.queries.length === 0) {
      setDisplayQuestions([]);
      return;
    }
    setDisplayQuestions(pickRandomQuestions(scene.queries, DEFAULT_EXAMPLES_CONFIG.questionCount));
  };

  const stopCarousel = () => {
    if (carouselTimer.current !== null) {
      clearInterval(carouselTimer.current);
      carouselTimer.current = null;
    }
  };

  const startCarousel = () => {
    stopCarousel();
    if (pausedByBlur.current || pausedByHover.current || document.hidden) return;
    carouselTimer.current = setInterval(() => {
      const { groupKey: gk, activeScene: idx, tradingDayOk: tok } = stateRef.current;
      const g =
        (tok === false
          ? SCENE_GROUPS.find((x) => x.key === "closed")
          : SCENE_GROUPS.find((x) => x.key === gk)) ?? SCENE_GROUPS[0]!;
      const len = g.scenes.length;
      if (len === 0) return;
      const next = (idx + 1) % len;
      setActiveScene(next);
      recompute(gk, next, tok);
    }, carouselIntervalMs);
  };

  const clearResume = () => {
    if (resumeTimer.current !== null) {
      clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
    }
  };

  const syncTradingDayUI = (trading: boolean) => {
    setTradingDayOk(trading);
    if (!trading) {
      setGroupKey("closed");
      setActiveScene(0);
    } else if (stateRef.current.groupKey === "closed") {
      const next = getSceneGroupKeyForDate(new Date());
      if (next !== "closed") {
        setGroupKey(next);
        setActiveScene(0);
      }
    }
  };

  // 交易日判定：走交易日历接口（上游不可达/无鉴权时接口层内部已按周一到周五兜底）。
  const refreshTradingDay = (force = false) => {
    const today = formatEast8Date(new Date());
    if (!force && tradingDayDate.current === today && stateRef.current.tradingDayOk !== null)
      return;
    tradingDayDate.current = today;
    void isTradingDay(today).then(
      (trading) => syncTradingDayUI(trading),
      () => syncTradingDayUI(isEast8WeekdayTradingDay(today)),
    );
  };

  // 初次挂载：问题首算 + 轮播启动 + 交易日检查 + 定时自检 + 失焦暂停
  useEffect(() => {
    recompute(stateRef.current.groupKey, 0, null);
    startCarousel();
    refreshTradingDay(true);
    groupCheckTimer.current = setInterval(() => {
      const today = formatEast8Date(new Date());
      if (today !== tradingDayDate.current) refreshTradingDay(true);
      if (stateRef.current.tradingDayOk === false) return;
      const next = getSceneGroupKeyForDate(new Date());
      if (next !== stateRef.current.groupKey) {
        setGroupKey(next);
        setActiveScene(0);
        recompute(next, 0, stateRef.current.tradingDayOk);
        clearResume();
        pausedByBlur.current = false;
        startCarousel();
      }
    }, 60_000);
    const onVis = () => {
      if (document.hidden) {
        if (carouselTimer.current !== null) {
          pausedByBlur.current = true;
          stopCarousel();
        }
      } else if (pausedByBlur.current) {
        pausedByBlur.current = false;
        if (resumeTimer.current === null && !pausedByHover.current) startCarousel();
      }
    };
    const onBlur = () => {
      if (carouselTimer.current !== null) {
        pausedByBlur.current = true;
        stopCarousel();
      }
    };
    const onFocus = () => {
      if (pausedByBlur.current) {
        pausedByBlur.current = false;
        if (resumeTimer.current === null && !document.hidden && !pausedByHover.current)
          startCarousel();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      stopCarousel();
      clearResume();
      if (groupCheckTimer.current !== null) clearInterval(groupCheckTimer.current);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 行宽 <1000 时隐藏场景 icon（release ResizeObserver 逻辑）
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const toggle = (w: number) => setCompact(w < 1000);
    toggle(row.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w =
          entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        toggle(w);
      }
    });
    ro.observe(row);
    return () => ro.disconnect();
  }, [groupKey]);

  const handleSceneClick = (index: number) => {
    setActiveScene(index);
    recompute(stateRef.current.groupKey, index, stateRef.current.tradingDayOk);
    stopCarousel();
    clearResume();
    resumeTimer.current = setTimeout(() => {
      resumeTimer.current = null;
      if (!pausedByBlur.current && !pausedByHover.current && !document.hidden)
        startCarousel();
    }, carouselResumeMs);
  };

  const handleTagClick = () => {
    if (!isLocalhost) return;
    const idx = ORDER.indexOf(stateRef.current.groupKey);
    const next = ORDER[(idx + 1) % ORDER.length]!;
    setGroupKey(next);
    if (next === "closed") setTradingDayOk(false);
    else if (stateRef.current.tradingDayOk === false) setTradingDayOk(true);
    setActiveScene(0);
    recompute(next, 0, next === "closed" ? false : true);
    stopCarousel();
    clearResume();
    pausedByBlur.current = false;
    if (!document.hidden) startCarousel();
  };

  if (group.scenes.every((s) => s.queries.length === 0)) return null;
  const active = group.scenes[activeScene];

  return (
    <section
      className="home-examples"
      aria-label="推荐场景轮播"
      onMouseEnter={() => {
        if (carouselTimer.current !== null) {
          pausedByHover.current = true;
          stopCarousel();
        } else {
          pausedByHover.current = true;
        }
      }}
      onMouseLeave={() => {
        pausedByHover.current = false;
        if (!pausedByBlur.current && !document.hidden && resumeTimer.current === null)
          startCarousel();
      }}
    >
      <div
        className={`home-examples__types-row${compact ? " home-examples__types-row--compact" : ""}`}
        role="tablist"
        aria-label="推荐场景"
        ref={rowRef}
      >
        <img
          className={`home-examples__tag-image${isLocalhost ? " home-examples__tag-image--clickable" : ""}`}
          src={group.tagImageSrc}
          alt={group.tagLabel}
          width={132}
          height={52}
          aria-hidden={isLocalhost ? "false" : "true"}
          role={isLocalhost ? "button" : "presentation"}
          tabIndex={isLocalhost ? 0 : -1}
          title={isLocalhost ? "点击切换测试：盘前 → 盘中上午 → 盘中午间 → 盘中下午 → 盘后 → 晚间 → 休市" : group.tagLabel}
          onClick={handleTagClick}
          onKeyDown={(e) => {
            if (!isLocalhost) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleTagClick();
            }
          }}
        />
        {group.scenes.map((scene, idx) => {
          if (scene.queries.length === 0) return null;
          const selected = idx === activeScene;
          return (
            <button
              key={scene.key}
              type="button"
              role="tab"
              className={`home-examples__type${selected ? " home-examples__type--active" : ""}`}
              aria-selected={selected ? "true" : "false"}
              title={`${scene.name} · ${scene.subtitle}`}
              onClick={() => handleSceneClick(idx)}
            >
              <span className="home-examples__type-icon" style={{ background: scene.iconBg }}>
                <img src={scene.iconSrc} alt="" width={24} height={24} />
              </span>
              <span className="home-examples__type-body">
                <span className="home-examples__type-text">{scene.name}</span>
                <span className="home-examples__type-sub">{scene.subtitle}</span>
              </span>
            </button>
          );
        })}
      </div>
      {active && (
        <Questions questions={displayQuestions} onSelect={onQuestionSelect} />
      )}
    </section>
  );
}
