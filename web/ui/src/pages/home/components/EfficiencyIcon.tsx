// 效率工具图标（源 `ui/src/ui/icons/efficiency.ts` 的 24 个 SVG 原样拷贝到 assets）。
// 源为 lit `html` 内联 SVG，这里改为 Vite 资源 URL + <img>，展示尺寸沿用源 CSS（卡片 20、管理 24/32）。

import type { EfficiencyIconKey } from "../homeToolsData";
import airedianImg from "../../../assets/efficiency/airedian-img.svg";
import aiyanbaoImg from "../../../assets/efficiency/aiyanbao-img.svg";
import allImg from "../../../assets/efficiency/all-img.svg";
import calendarImg from "../../../assets/efficiency/calendar-img.svg";
import navCykxImg from "../../../assets/efficiency/nav-cykx-img.svg";
import navDocsImg from "../../../assets/efficiency/nav-docs-img.svg";
import navDxjgdbImg from "../../../assets/efficiency/nav-dxjgdb-img.svg";
import navF9YImg from "../../../assets/efficiency/nav-f9-y-img.svg";
import navGlrfxYImg from "../../../assets/efficiency/nav-glrfx-y-img.svg";
import navGsggPImg from "../../../assets/efficiency/nav-gsgg-p-img.svg";
import navHqImg from "../../../assets/efficiency/nav-hq-img.svg";
import navJjsxImg from "../../../assets/efficiency/nav-jjsx-img.svg";
import navLcf10PImg from "../../../assets/efficiency/nav-lcf10-p-img.svg";
import navLcpmImg from "../../../assets/efficiency/nav-lcpm-img.svg";
import navShiwuguanliImg from "../../../assets/efficiency/nav-shiwuguanli-img.svg";
import navToolImg from "../../../assets/efficiency/nav-tool-img.svg";
import navWddyYImg from "../../../assets/efficiency/nav-wddy-y-img.svg";
import navWeixunPImg from "../../../assets/efficiency/nav-weixun-p-img.svg";
import navYhlcYImg from "../../../assets/efficiency/nav-yhlc-y-img.svg";
import navZcyjImg from "../../../assets/efficiency/nav-zcyj-img.svg";
import navZhuantiImg from "../../../assets/efficiency/nav-zhuanti-img.svg";
import navZspmImg from "../../../assets/efficiency/nav-zspm-img.svg";
import yanbaoPImg from "../../../assets/efficiency/yanbao-p-img.svg";
import yujingImg from "../../../assets/efficiency/yujing-img.svg";

export const efficiencyIconUrls: Record<EfficiencyIconKey, string> = {
  airedianImg,
  aiyanbaoImg,
  allImg,
  calendarImg,
  navCykxImg,
  navDocsImg,
  navDxjgdbImg,
  navF9YImg,
  navGlrfxYImg,
  navGsggPImg,
  navHqImg,
  navJjsxImg,
  navLcf10PImg,
  navLcpmImg,
  navShiwuguanliImg,
  navToolImg,
  navWddyYImg,
  navWeixunPImg,
  navYhlcYImg,
  navZcyjImg,
  navZhuantiImg,
  navZspmImg,
  yanbaoPImg,
  yujingImg,
};

export const EFFICIENCY_ICON_KEYS = Object.keys(efficiencyIconUrls) as EfficiencyIconKey[];

export function EfficiencyIcon({
  iconKey,
  size = 24,
  className,
}: {
  iconKey: EfficiencyIconKey;
  size?: number;
  className?: string;
}) {
  return (
    <img
      className={className}
      src={efficiencyIconUrls[iconKey]}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
