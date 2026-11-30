// 技能广场头部 banner 轮播（对标源 skills-banner-carousel.ts）。
// 固定两张：发现技能链路 / 数学家系列；自动轮播 4000ms，hover/隐藏暂停，指示器切换后 5s 恢复。
// 图片资源由源 model-icon/skills 原样拷贝（web/ui/src/assets/skills）。

import { useCallback, useEffect, useRef, useState } from "react";
import bannerDiscover from "../../../assets/skills/banner-discover.png";
import bannerMath from "../../../assets/skills/banner-math.png";
import bannerDiscoverMobile from "../../../assets/skills/banner-discover-mobile.png";
import bannerMathMobile from "../../../assets/skills/banner-math-mobile.png";

const AUTOPLAY_MS = 4000;
const RESUME_MS = 5000;

export function BannerCarousel() {
  const [index, setIndex] = useState(0);
  const [animate, setAnimate] = useState(true);
  const [pausedHover, setPausedHover] = useState(false);
  const autoRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const resumeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(() => {
    if (autoRef.current) {
      clearInterval(autoRef.current);
      autoRef.current = null;
    }
  }, []);

  const start = useCallback(() => {
    stop();
    if (resumeRef.current) return;
    autoRef.current = setInterval(() => {
      setAnimate(true);
      setIndex((i) => (i + 1) % 2);
    }, AUTOPLAY_MS);
  }, [stop]);

  useEffect(() => {
    if (pausedHover || document.hidden) {
      stop();
      return;
    }
    start();
    return stop;
  }, [pausedHover, start, stop]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) stop();
      else if (!pausedHover) start();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [pausedHover, start, stop]);

  useEffect(() => stop, [stop]);

  const go = (i: number) => {
    if (i === index) return;
    setAnimate(true);
    setIndex(i);
    stop();
    if (resumeRef.current) clearTimeout(resumeRef.current);
    resumeRef.current = setTimeout(() => {
      resumeRef.current = null;
      if (!pausedHover && !document.hidden) start();
    }, RESUME_MS);
  };

  return (
    <div
      className="skills-banner"
      role="region"
      aria-roledescription="carousel"
      aria-label="技能广场 banner 轮播"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go((index + 1) % 2);
        else if (e.key === "ArrowRight") go((index + 1) % 2);
      }}
      onMouseEnter={() => setPausedHover(true)}
      onMouseLeave={() => setPausedHover(false)}
    >
      <div className="home-banner__viewport">
        <div
          className={`home-banner__track${animate ? " home-banner__track--animate" : ""}`}
          style={{ transform: `translateX(${-index * 100}%)` }}
        >
          <div className="home-banner__slide" role="group" aria-label="按交易节奏发现技能链路">
            <img className="skills-banner__image skills-banner__image--desktop" src={bannerDiscover} alt="按交易节奏发现技能链路" />
            <img className="skills-banner__image skills-banner__image--mobile" src={bannerDiscoverMobile} alt="按交易节奏发现技能链路" />
          </div>
          <div className="home-banner__slide" role="group" aria-label="数学家系列">
            <img className="skills-banner__image skills-banner__image--desktop" src={bannerMath} alt="数学家系列" />
            <img className="skills-banner__image skills-banner__image--mobile" src={bannerMathMobile} alt="数学家系列" />
          </div>
        </div>
      </div>
      <div className="home-banner__dots" role="tablist" aria-label="轮播指示器">
        {[0, 1].map((i) => (
          <button
            key={i}
            type="button"
            role="tab"
            className={`home-banner__dot${i === index ? " home-banner__dot--active" : ""}`}
            aria-selected={i === index ? "true" : "false"}
            aria-label={`第 ${i + 1} 张，共 2 张`}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </div>
  );
}
