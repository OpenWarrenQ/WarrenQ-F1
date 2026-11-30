// Home 右下角 banner 数据（对标源 home-task-page.ts BANNER_PLACEHOLDERS）。
// 三张运营图从源 `ui/public/figma/home-banner/` 原样拷贝；首张保留 UCF 功能编码点击语义。

import type { HomeBannerItem } from "./components/HomeBanner";
import bannerComingSoon from "../../assets/home-banner/banner-coming-soon.png";
import bannerWarrenqF1 from "../../assets/home-banner/banner-warrenq-f1.png";
import bannerDataMapMcp from "../../assets/home-banner/banner-data-map-mcp.png";

export const HOME_BANNER_ITEMS: readonly HomeBannerItem[] = [
  {
    id: "banner-coming-soon",
    imageUrl: bannerComingSoon,
    alt: "冲之量化，重磅上线",
    titleMain: "冲之量化",
    menuCode: "WQ_QUANT_CHONGZHI",
  },
  {
    id: "banner-warrenq-f1",
    imageUrl: bannerWarrenqF1,
    alt: "WarrenQ F1",
  },
  {
    id: "banner-data-map-mcp",
    imageUrl: bannerDataMapMcp,
    alt: "数据地图 MCP",
  },
];
