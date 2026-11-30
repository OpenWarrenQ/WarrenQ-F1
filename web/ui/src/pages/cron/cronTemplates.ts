// 定时任务模板卡片：每日晨报、盘后分析、个股异动监控、重点个股事件盯盘。
// 背景/图标为源 cron-icons PNG 原样拷贝（web/ui/src/assets/cron/），禁止改 lit，展示层 React 重写。
// skills 为模板关联技能（name/value）：提示词正文中的「技能名」在打开模板时按元数据
// 转为 `[skill key="..." name="..." meta="{...}"/]` 再进富输入框，框内显示为 skill chip 块；
// 不再预填白名单透传 toolsAllow；prompt 为表单预填文本；
// 调度字段按源 handleUseTemplate 推导（含 weekly 交易日收敛为 false）。
import type { CronDraft } from "./components/CronForm";
import { serializeSkillTag } from "../../shared/lib/composerTags";
import cronBg1 from "../../assets/cron/cron-bg-1.png";
import cronBg2 from "../../assets/cron/cron-bg-2.png";
import cronBg3 from "../../assets/cron/cron-bg-3.png";
import cronBg4 from "../../assets/cron/cron-bg-4.png";
import cronIcon1 from "../../assets/cron/cron-icon-1.png";
import cronIcon2 from "../../assets/cron/cron-icon-2.png";
import cronIcon3 from "../../assets/cron/cron-icon-3.png";
import cronIcon4 from "../../assets/cron/cron-icon-4.png";

export interface TemplateSkill { name: string; value: string; }

export interface CronTemplatePreset {
  value: string;
  id: string;
  title: string;
  description: string;
  tags: string[];
  bg: string;
  icon: string;
  updateTime: string;
  skills: TemplateSkill[];
  /** 使用模板 → 预填表单。 */
  draft: () => Partial<CronDraft>;
}

export const CRON_TEMPLATES: CronTemplatePreset[] = [
  {
    value: "daily-report",
    id: "1",
    title: "每日晨报",
    description: "盘前自动汇总全球宏观与中国市场要闻",
    tags: ["市场概览", "要闻精选", "盘前推送"],
    bg: `url("${cronBg1}") center / cover no-repeat`,
    icon: cronIcon1,
    updateTime: "05-21 08:00:00",
    skills: [],
    draft: () => ({
      taskName: "每日晨报",
      prompt: `请按照以下规则创建每日晨报：


步骤 1：获取时间锚点
确认当前日期，计算24小时窗口（昨天此时 → 现在）


步骤 2：全球核心新闻采集
- 收集全球宏观经济要闻（美联储、欧央行、PBOC等主要央行动态；地缘政治重大事件；全球大类资产异动）
- 收集中国市场政策消息（国务院/央行/证监会/发改委等）
- 收集亚太市场开盘前要点（隔夜美股表现、亚太早盘情绪）


步骤 3：自选池关联分析
- 读取自选股
- 如果自选池为空，跳过此步骤，在报告中提示"自选池为空，可通过'添加自选'补充标的"
- 对每个自选标的：
  a. 检查是否有24小时内相关公告 
  b. 检查是否有最新研报覆盖
  c. 获取近期行情关键指标
  d. 判断新闻面是否对标的构成潜在催化


步骤 4：输出晨报
晨报结构：
# 每日晨报 | {日期}


## 一、全球宏观速览
[隔夜美股/欧股/亚太表现]
[主要央行政策动态]
[地缘政治/大宗商品异动]


## 二、中国市场要闻
[政策面]
[行业动态]
[资金面]


## 三、自选池关联简报
[逐标的：公告/研报/行情/新闻催化]


## 四、今日关注
[当日重要数据发布/事件日历]


## 风险提示
本晨报由AI自动生成，不构成投资建议。


约束：
- 所有数据标注来源与时间戳
- 涉及未来判断标注置信度与失效条件
- 不编造任何精确数字`,
      scheduleMode: "regular",
            regularCadence: "daily",
            dailyTime: "09:00",
            tradingDayOnly: true,
    }),
  },
  {
    value: "post-market-analysis",
    id: "2",
    title: "盘后分析",
    description: "收盘后六维透视，一份报告看透全天",
    tags: ["个股跟踪", "趋势分析", "机会挖掘"],
    bg: `url("${cronBg2}") center / cover no-repeat`,
    icon: cronIcon2,
    updateTime: "05-21 15:30:00",
    skills: [],
    draft: () => ({
      taskName: "盘后分析-中际旭创",
      prompt: `请为中际旭创（300308.SZ）生成盘后分析。行情以最近一个已收盘的 A 股交易日为准，标题注明实际交易日期。财务、公告、研报和行业资料以报告生成时可核实的信息为准。

## 一、行情复盘
列出当日涨跌幅、成交量、换手率和振幅，分析近 5 个和 20 个交易日的走势，比较同期相对沪深 300 和创业板指的强弱。有资金流向数据时说明方向和口径。

## 二、财务基本面
梳理最新披露的营业收入、归母净利润及同比增速，分析近 4–8 个季度的 ROE、毛利率和净利率趋势，列出 PE（TTM）及历史分位，并概括资产负债结构要点。

## 三、近期重要公告
摘要最新重大事项、业绩预告和快报。查询确认无重大公告时写「本期无重大公告」，查询未完成时写「数据暂缺」。

## 四、研报观点
汇总近一个月主流券商的主要观点，标注机构和发布日期。评级分布和目标价区间只统计实际披露的样本。

## 五、行业与竞争格局
梳理光通信和光模块行业近期动态，选取同业可比公司，按可获得的同口径指标做简要对比。

## 六、综合评估
基于前五项给出一句话结论，注明高、中或低置信度及依据。列出 3–5 条核心逻辑、主要风险、关键前提和判断失效的条件。

## 输出要求
关键数据注明来源、日期和口径。区分事实、共识、机构观点和分析判断。缺失或无法核实的数据标为「数据暂缺」，并说明对结论的影响。结论限于研究分析和风险观察。`,
      scheduleMode: "regular",
            regularCadence: "weekly",
            weeklyTime: "16:30",
            weeklyWeekdays: [1, 2, 3, 4, 5],
            tradingDayOnly: false,
    }),
  },
  {
    value: "anomaly-monitoring",
    id: "3",
    title: "个股异动监控",
    description: "盘中实时盯盘，股价异动即刻告警",
    tags: ["监控任务", "股价异动", "实时告警"],
    bg: `url("${cronBg3}") center / cover no-repeat`,
    icon: cronIcon3,
    updateTime: "05-21 10:00:00",
    skills: [],
    draft: () => ({
      taskName: "个股异动监控-恒生电子",
      prompt: `请按照以下规则检查当日股价异动：
监控标的：恒生电子
监控规则：对比前一交易日收盘价，当日跌幅 ≥3% 时触发告警
监控区间：仅在 A 股交易日执行（监控时段由右侧表单统一设置）
监控频率：以右侧表单设置的监控间隔为准

输出规则：
- 满足条件时自动生成异常提示报告，包含：标的名称、当前价格、涨跌幅、触发时间、风险提示
- 未触发条件时静默执行，不输出任何内容`,
      scheduleMode: "monitor",
            monitorCadence: "byMinute",
            monitorInterval: 5,
            monitorWeekdays: [1, 2, 3, 4, 5],
            monitorActiveStart: "09:00",
            monitorActiveEnd: "15:40",
            tradingDayOnly: true,
    }),
  },
  {
    value: "event-monitoring",
    id: "4",
    title: "重点个股事件盯盘",
    description: "实时捕捉个股公告、新闻、研报动态",
    tags: ["间隔执行", "公告/新闻/研报", "事件分级"],
    bg: `url("${cronBg4}") center / cover no-repeat`,
    icon: cronIcon4,
    updateTime: "05-21 09:00:00",
    skills: [],
    draft: () => ({
      taskName: "重点个股事件盯盘-宁德时代",
      prompt: `请按照以下规则创建重点个股事件盯盘：
监控标的：宁德时代（300750）

信息源：公告、新闻、研报

时效过滤：仅处理距当前时刻 24小时以内发布的公告、新闻、研报，自动去重（同一条目不重复推送）。首次启动时以启动时刻为起点，不追溯历史数据。

事件分级及输出规则：
🔴 一级（重大事件）—— 业绩预告/快报/修正、重大资产重组/并购、大股东增减持/回购、停复牌、立案调查/行政处罚、退市风险警示、重大突发新闻、券商首次覆盖或大幅调整评级的研报
- 标的名称 + 事件标题 + 信息源类型（公告/新闻/研报） + 发布时间
- 核心内容摘要（3 句以内，提炼关键数据和事实）
- 潜在影响判断：利好 📈 / 利空 📉 / 中性 ➡️
- 影响量化评估：参考历史类似事件，预估次日涨跌幅中位数
- 建议操作：如"建议重新评估仓位"/"关注次日集合竞价异动"

🟡 二级（重要事件）—— 股东大会/董事会决议、定增/配股/可转债方案、高管变动、关联交易、股权激励/员工持股、行业政策新闻、券商维持/跟踪研报
- 列出事件标题 + 信息源类型 + 一句话摘要
- 标注需要后续跟踪的事项

🟢 三级（常规事件）—— 日常经营合同、投资者关系活动记录、常规新闻报道、常规研报观点更新、其他常规披露
- 简要清单，仅列事件标题 + 信息源类型
- 标注值得深度阅读的条目

输出要求：
- 全文控制在 800 字以内，以HTML格式展示
- 一级事件单独详细展示，二三级事件合并为简要清单
- 本次扫描无新事件时静默执行，不输出任何内容`,
      scheduleMode: "monitor",
            monitorCadence: "byHour",
            monitorInterval: 3,
            monitorWeekdays: [1, 2, 3, 4, 5],
            monitorActiveStart: "00:00",
            monitorActiveEnd: "23:59",
            tradingDayOnly: true,
    }),
  },
];

export function findCronTemplate(value: string): CronTemplatePreset | undefined {
  return CRON_TEMPLATES.find((c) => c.value === value);
}

/**
 * 模板提示词中的「技能名」按模板元数据转为结构化标签（对标源 `buildTemplatePromptSegments`）：
 * 命中区间（含括号）整体替换为 `[skill key="..." name="..." meta="{...}"/]`，全部命中处替换；
 * 无命中返回原文本。重叠命中保留靠前者（按 start 排序后跳过重叠）。
 */
export function withTemplateSkillTags(prompt: string, skills: TemplateSkill[]): string {
  if (!prompt || skills.length === 0) return prompt;
  interface Match {
    skill: TemplateSkill;
    start: number;
    end: number;
  }
  const matches: Match[] = [];
  for (const skill of skills) {
    if (!skill.name) continue;
    const marker = `「${skill.name}」`;
    let idx = prompt.indexOf(marker);
    while (idx !== -1) {
      matches.push({ skill, start: idx, end: idx + marker.length });
      idx = prompt.indexOf(marker, idx + marker.length);
    }
  }
  if (matches.length === 0) return prompt;
  matches.sort((a, b) => a.start - b.start);
  let out = "";
  let pos = 0;
  let lastEnd = 0;
  for (const m of matches) {
    if (m.start < lastEnd) continue;
    out += prompt.slice(pos, m.start);
    out += serializeSkillTag({ skillKey: m.skill.value, name: m.skill.name });
    pos = m.end;
    lastEnd = m.end;
  }
  out += prompt.slice(pos);
  return out;
}

/** 使用模板 → 预填表单：prompt 已按模板 skills 转为带元数据的标签，框内即 chip 块。 */
export function buildTemplateDraft(card: CronTemplatePreset): Partial<CronDraft> {
  const d = card.draft();
  if (typeof d.prompt === "string" && d.prompt && card.skills.length > 0) {
    d.prompt = withTemplateSkillTags(d.prompt, card.skills);
  }
  return d;
}