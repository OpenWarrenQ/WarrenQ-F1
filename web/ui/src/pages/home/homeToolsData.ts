// 效率工具数据层（对标源 `ui/src/ui/views/home/tools/home-tools-data.ts` 的静态部分）。
// 源项目 UCF NavigateMenus 动态池依赖终端桥接，本仓库未接入，保留静态默认池 + 全部池；
// 分页/去重/上限/localStorage 语义与源一致，仅存储键改为 xiaoq 命名空间。

export type EfficiencyIconKey =
  | "airedianImg"
  | "aiyanbaoImg"
  | "allImg"
  | "calendarImg"
  | "navCykxImg"
  | "navDocsImg"
  | "navDxjgdbImg"
  | "navF9YImg"
  | "navGlrfxYImg"
  | "navGsggPImg"
  | "navHqImg"
  | "navJjsxImg"
  | "navLcf10PImg"
  | "navLcpmImg"
  | "navShiwuguanliImg"
  | "navToolImg"
  | "navWddyYImg"
  | "navWeixunPImg"
  | "navYhlcYImg"
  | "navZcyjImg"
  | "navZhuantiImg"
  | "navZspmImg"
  | "yanbaoPImg"
  | "yujingImg";

export interface EfficiencyTool {
  id: string;
  label: string;
  iconKey: EfficiencyIconKey;
  /** 终端功能入口（本期仅展示，不直接跳转） */
  href?: string;
  category: string;
  /** UCF 功能编码；点击卡片时透传给终端执行 */
  functionCode?: string;
  /** 兼容保留：菜单编码，仅作展示/排查 */
  menuCode?: string;
  /** 兼容保留：真实菜单编码 */
  realMenuCode?: string;
}

export const EFFICIENCY_TOOL_MAX = 12;
export const EFFICIENCY_TOOL_PAGE_SIZE = 4;
export const EFFICIENCY_STORAGE_KEY = "xiaoq.home.efficiency-tools.v1";

/** 静态默认 4 项（非 UCF 环境首屏）。 */
export const DEFAULT_EFFICIENCY_TOOLS: readonly EfficiencyTool[] = [
  {
    id: "global-calendar",
    label: "全球财经日历",
    iconKey: "calendarImg",
    href: "/tool/global-calendar",
    category: "行情",
  },
  {
    id: "stock-calendar",
    label: "股市日历",
    iconKey: "navZcyjImg",
    href: "/tool/stock-calendar",
    category: "行情",
  },
  {
    id: "china-macro",
    label: "中国宏观",
    iconKey: "navGlrfxYImg",
    href: "/tool/china-macro",
    category: "宏观",
  },
  {
    id: "a-stock-browser",
    label: "A股数据浏览器",
    iconKey: "navHqImg",
    href: "/tool/a-stock-browser",
    category: "股票",
  },
] as const;

/** 全量可选池（管理弹窗用，最多 12 项）。 */
export const ALL_EFFICIENCY_TOOLS: readonly EfficiencyTool[] = [
  ...DEFAULT_EFFICIENCY_TOOLS,
  {
    id: "report-strip",
    label: "脱水财报",
    iconKey: "aiyanbaoImg",
    href: "/tool/report-strip",
    category: "股票",
  },
  {
    id: "market-board",
    label: "沪深京市场综合屏",
    iconKey: "navHqImg",
    href: "/tool/market-board",
    category: "行情",
  },
  {
    id: "announcement",
    label: "沪深北公告",
    iconKey: "navGsggPImg",
    href: "/tool/announcement",
    category: "公司",
  },
  {
    id: "finance-compare",
    label: "股票财务对比",
    iconKey: "navLcf10PImg",
    href: "/tool/finance-compare",
    category: "股票",
  },
  {
    id: "hk-browser",
    label: "港股数据浏览器",
    iconKey: "navGsggPImg",
    href: "/tool/hk-browser",
    category: "股票",
  },
  {
    id: "macro-policy",
    label: "宏观政策",
    iconKey: "navDxjgdbImg",
    href: "/tool/macro-policy",
    category: "宏观",
  },
  {
    id: "rate-trend",
    label: "利率走势分析",
    iconKey: "airedianImg",
    href: "/tool/rate-trend",
    category: "债券",
  },
  {
    id: "condition-filter",
    label: "条件选股",
    iconKey: "navToolImg",
    href: "/tool/condition-filter",
    category: "股票",
  },
  {
    id: "valuation",
    label: "估值计算",
    iconKey: "navLcpmImg",
    href: "/tool/valuation",
    category: "投资机会",
  },
  {
    id: "event-news",
    label: "财经资讯",
    iconKey: "navCykxImg",
    href: "/tool/news",
    category: "资讯",
  },
  {
    id: "risk-warning",
    label: "风险预警",
    iconKey: "yujingImg",
    href: "/tool/risk-warning",
    category: "风控",
  },
] as const;

const KNOWN_ICON_KEYS = new Set<string>([
  "airedianImg",
  "aiyanbaoImg",
  "allImg",
  "calendarImg",
  "navCykxImg",
  "navDocsImg",
  "navDxjgdbImg",
  "navF9YImg",
  "navGlrfxYImg",
  "navGsggPImg",
  "navHqImg",
  "navJjsxImg",
  "navLcf10PImg",
  "navLcpmImg",
  "navShiwuguanliImg",
  "navToolImg",
  "navWddyYImg",
  "navWeixunPImg",
  "navYhlcYImg",
  "navZcyjImg",
  "navZhuantiImg",
  "navZspmImg",
  "yanbaoPImg",
  "yujingImg",
]);

/** 分页：仅 >4 显示切换，单页 4 项，页码从 0 起。 */
export function getEfficiencyPageCount(total: number): number {
  return Math.max(1, Math.ceil(total / EFFICIENCY_TOOL_PAGE_SIZE));
}

export function getEfficiencyPageItems(
  tools: readonly EfficiencyTool[],
  page: number,
): readonly EfficiencyTool[] {
  const count = getEfficiencyPageCount(tools.length);
  const p = Math.max(0, Math.min(page, count - 1));
  const start = p * EFFICIENCY_TOOL_PAGE_SIZE;
  return tools.slice(start, start + EFFICIENCY_TOOL_PAGE_SIZE);
}

/** 去重 + 过滤非法 icon + 截断至上限。 */
export function normalizeTools(input: unknown): EfficiencyTool[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: EfficiencyTool[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const iconKey = typeof rec.iconKey === "string" ? rec.iconKey.trim() : "";
    const category = typeof rec.category === "string" ? rec.category.trim() : "其他";
    const href = typeof rec.href === "string" ? rec.href.trim() : undefined;
    const functionCode =
      typeof rec.functionCode === "string" ? rec.functionCode.trim() : undefined;
    const menuCode = typeof rec.menuCode === "string" ? rec.menuCode.trim() : undefined;
    const realMenuCode =
      typeof rec.realMenuCode === "string" ? rec.realMenuCode.trim() : undefined;
    if (!id || !label || !KNOWN_ICON_KEYS.has(iconKey)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label,
      iconKey: iconKey as EfficiencyIconKey,
      href: href || undefined,
      category,
      functionCode: functionCode || undefined,
      menuCode: menuCode || undefined,
      realMenuCode: realMenuCode || undefined,
    });
    if (out.length >= EFFICIENCY_TOOL_MAX) break;
  }
  return out;
}

export function loadEfficiencyTools(): EfficiencyTool[] {
  try {
    const raw = localStorage.getItem(EFFICIENCY_STORAGE_KEY);
    if (raw == null) return [...DEFAULT_EFFICIENCY_TOOLS];
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeTools(parsed);
    return normalized.length > 0 ? normalized : [...DEFAULT_EFFICIENCY_TOOLS];
  } catch {
    return [...DEFAULT_EFFICIENCY_TOOLS];
  }
}

export function saveEfficiencyTools(tools: readonly EfficiencyTool[]): void {
  try {
    const normalized = normalizeTools(tools);
    localStorage.setItem(
      EFFICIENCY_STORAGE_KEY,
      JSON.stringify(normalized.slice(0, EFFICIENCY_TOOL_MAX)),
    );
  } catch {
    // 私密模式 / 配额不足时忽略
  }
}

/** 管理弹窗可选池 = 全量 - 已选（按 id 去重）。 */
export function getAvailableTools(
  selectedIds: ReadonlySet<string>,
): readonly EfficiencyTool[] {
  return ALL_EFFICIENCY_TOOLS.filter((t) => !selectedIds.has(t.id));
}
