/**
 * Home 示例轮播 — 数据层（Figma 6140-73788 / 6140-73167 等 26-0520 优化稿）。
 * 与 release ui/src/ui/views/home/examples/home-examples-data.ts 同内容（去 lit 依赖，纯数据）。
 */

export interface HomeExamplesConfig {
  carouselIntervalMs: number;
  carouselResumeMs: number;
  questionCount: number;
  tags: readonly string[];
}

export type MarketTag = "pre" | "intraday" | "post" | "evening" | "closed";
export type SceneGroupKey =
  | "pre"
  | "intraday-morning"
  | "intraday-noon"
  | "intraday-afternoon"
  | "post"
  | "evening"
  | "closed";

export interface MarketScene {
  key: string;
  name: string;
  /** 副标题/简介（Figma 卡片第二行，如“昨日行情回顾”） */
  subtitle: string;
  queries: readonly string[];
  /** 稿件 24×24 图标（/figma/home-examples/v2/*.svg） */
  iconSrc: string;
  /** 图标 36×36 容器背景色（Figma 6140:73788 汇总） */
  iconBg: string;
}

export interface SceneGroup {
  key: SceneGroupKey;
  tag: MarketTag;
  tagLabel: string;
  /** 标签小图标（保留兼容，V2 首节点改用 tagImageSrc） */
  tagIconSrc: string;
  /** 渐变背景（历史保留） */
  tagBg: string;
  tagColor: string;
  /** 首标签图片（132×52，Figma 6140:73169 等） */
  tagImageSrc: string;
  /** 首标签副标题（Figma 盘前“洞机谋局定胜”等，预留） */
  tagSubtitle?: string;
  scenes: readonly MarketScene[];
}

// ── V2 图标资源（Figma 6140:73788 汇总已下载至 ui/public/figma/home-examples/v2/） ──
// 命名注意：fupan.svg 实际为“公告研究” (#FFF8ED)，fupan2.svg 为“复盘” (#E6E7FE) —— 按 Figma 节点 6140:73790/73791 区分
const V2 = {
  fupan: "/figma/home-examples/v2/fupan.svg", // 公告研究 #FFF8ED
  fupan2: "/figma/home-examples/v2/fupan2.svg", // 复盘 #E6E7FE
  haiwai: "/figma/home-examples/v2/haiwai.svg", // 海外 #EBF5FF
  hangye: "/figma/home-examples/v2/hangye.svg", // 行业政策 #EFF0FE
  chenhui: "/figma/home-examples/v2/chenhui.svg", // 晨会 #EBF5FF
  gegu: "/figma/home-examples/v2/gegu.svg", // 个股 #FFEDED
  fengxian: "/figma/home-examples/v2/fengxian.svg", // 风险预警 #FFEDED
  baogao: "/figma/home-examples/v2/baogao.svg", // 报告 #FFF8ED
  cailiao: "/figma/home-examples/v2/cailiao.svg", // 材料 #EBF5FF
  celue: "/figma/home-examples/v2/celue.svg", // 策略 #EBF5FF
  hegui: "/figma/home-examples/v2/hegui.svg", // 合规 #D3F4FA
  kehu: "/figma/home-examples/v2/kehu.svg", // 客户沟通 #EFF0FE
  shuju: "/figma/home-examples/v2/shuju.svg", // 数据 #EFF0FE
  tishi: "/figma/home-examples/v2/tishi.svg", // 提示 #EBF5FF
  zijin: "/figma/home-examples/v2/zijin.svg", // 资金 #FFF8ED
  zuhe: "/figma/home-examples/v2/zuhe.svg", // 组合 #FFF8ED
  qingdan: "/figma/home-examples/v2/qingdan.svg", // 清单 #EBF5FF
  jiankong: "/figma/home-examples/v2/jiankong.svg", // 监控 #EBF5FF
  jiaoyi: "/figma/home-examples/v2/jiaoyi.svg", // 交易 #EBF5FF
  jihui: "/figma/home-examples/v2/jihui.svg", // 机会 #EBF5FF
  gongsi: "/figma/home-examples/v2/gongsi-new.svg", // 公司研究 #D3F4FA (6659:78758)
  gongzuo: "/figma/home-examples/v2/gongzuo.svg", // 工作 #E6E7FE
} as const;

// Fallback：对未迁移的旧图标路径做兼容（仍可用，但 V2 优先）
const BG = {
  orange: "#FFF8ED",
  blue: "#EBF5FF",
  pink: "#FFEDED",
  purple: "#E6E7FE",
  lightPurple: "#EFF0FE",
  cyan: "#D3F4FA",
} as const;

const TAG_ICON = {
  pre: "/figma/home-examples/tag-icon-panqian.svg",
  intraday: "/figma/home-examples/tag-icon-panzhong.svg",
  post: "/figma/home-examples/tag-icon-panhou.svg",
  evening: "/figma/home-examples/tag-icon-wanjian.svg",
  closed: "/figma/home-examples/icons/evening-01-gongsi.svg",
} as const;

const TAG_IMAGE = {
  pre: "/figma/home-examples/tags/v2/tag-panqian-v2.png",
  intraday: "/figma/home-examples/tags/v2/tag-panzhong-v2.png",
  post: "/figma/home-examples/tags/v2/tag-panhou-v2.png",
  evening: "/figma/home-examples/tags/v2/tag-wanjian-v2.png",
  closed: "/figma/home-examples/tags/v2/tag-xiushi-v2.png",
} as const;

// ── 场景数据（名称/副标题/queries 严格对齐 0820-3.2.4 V1.2 + Figma 6140 系列） ──────

const SCENES_PRE: readonly MarketScene[] = [
  {
    key: "market-review",
    name: "市场复盘",
    subtitle: "昨日行情回顾",
    iconSrc: V2.fupan2,
    iconBg: BG.purple,
    queries: [
      "整理一份昨日 A 股复盘报告，覆盖指数、成交额、涨跌停和市场情绪",
      "总结昨天最重要的财经资讯，按宏观、行业、公司三个层级分类",
      "复盘昨天领涨和领跌的行业板块，并解释主要驱动因素",
    ],
  },
  {
    key: "overnight-macro",
    name: "隔夜与宏观",
    subtitle: "全球市场脉动",
    iconSrc: V2.haiwai,
    iconBg: BG.blue,
    queries: [
      "发送隔夜美股三大指数、热门中概股和主要科技股表现",
      "总结隔夜全球市场变化，并评估对今天 A 股开盘的潜在影响",
      "发送今天国内外重要经济数据发布时间表",
    ],
  },
  {
    key: "policy-industry",
    name: "政策行业动态",
    subtitle: "政策风向解读",
    iconSrc: V2.hangye,
    iconBg: BG.lightPurple,
    queries: [
      "汇总昨晚到今晨的重要政策新闻，并按影响市场的优先级排序",
      "解读最新宏观政策，梳理直接受益、间接受益和承压行业",
      "整理今日开盘前需要关注的地缘、贸易和制裁相关事件",
    ],
  },
  {
    key: "institution-view",
    name: "机构观点",
    subtitle: "机构研判精选",
    iconSrc: V2.chenhui,
    iconBg: BG.blue,
    queries: [
      "汇总今日主要机构晨会观点，并按宏观、策略、行业和个股分类",
      "比较不同机构对今日市场方向的共识与分歧",
      "对比本周与上周机构推荐方向，识别观点转向的行业",
    ],
  },
  {
    key: "stock-event",
    name: "个股事件",
    subtitle: "公司动态聚焦",
    iconSrc: V2.gegu,
    iconBg: BG.pink,
    queries: [
      "整理昨晚至今晨 A 股重要公告，按影响程度排序",
      "筛选今日涉及分红、回购、增减持和解禁的重点公司",
      "分析【公司名称】最新公告的核心变化、潜在影响和风险点",
    ],
  },
  {
    key: "holding-risk",
    name: "持仓与风险",
    subtitle: "仓位风险把控",
    iconSrc: V2.fengxian,
    iconBg: BG.pink,
    queries: [
      "汇总【持仓组合】今晨新增的公告、新闻、研报和风险信息",
      "生成今日持仓关注清单，标出需要重点观察的信号",
      "每天开盘前发送个人持仓重点提示，只推送有新增变化的标的",
    ],
  },
  {
    key: "pre-market-prep",
    name: "盘前准备",
    subtitle: "今日操作策略",
    iconSrc: V2.hangye,
    iconBg: BG.lightPurple,
    queries: [
      "生成一份盘前综合简报，汇总昨日复盘、隔夜市场、今日事件和持仓提示",
      "根据今晨重要信息整理今日晨会发言提纲",
      "整理今日待完成的研究、客户沟通和风险检查事项并按优先级排序",
    ],
  },
];

const SCENES_INTRADAY_MORNING: readonly MarketScene[] = [
  {
    key: "market-monitor",
    name: "大盘监控",
    subtitle: "全景行情扫描",
    iconSrc: V2.jiankong,
    iconBg: BG.blue,
    queries: [
      "实时监控上证指数、深证成指、创业板指和恒生指数的涨跌与成交变化",
      "分析当前市场上涨下跌家数、涨停跌停数和情绪温度",
      "监控大盘风格变化，提示大盘与小盘、成长与价值的强弱切换",
    ],
  },
  {
    key: "sector-capital",
    name: "板块资金",
    subtitle: "主力动向追踪",
    iconSrc: V2.zijin,
    iconBg: BG.orange,
    queries: [
      "监控盘中行业板块涨跌幅排名及排名变化",
      "识别盘中资金从哪些板块流出、向哪些板块切换",
      "监控【自选行业】的成交额、涨停家数和核心个股表现",
    ],
  },
  {
    key: "stock-move",
    name: "个股异动",
    subtitle: "股票异动预警",
    iconSrc: V2.fengxian,
    iconBg: BG.pink,
    queries: [
      "当【自选股】盘中涨跌幅超过【阈值】时立即提醒并查找原因",
      "监控自选股的价格、成交量和换手率异常",
      "筛选当前异动幅度较大的股票，并按事件驱动和资金驱动分类",
    ],
  },
  {
    key: "event-interpret",
    name: "事件解读",
    subtitle: "大事深度解码",
    iconSrc: V2.fupan,
    iconBg: BG.orange,
    queries: [
      "解读刚刚发布的【事件名称】，列出事实、影响路径和风险点",
      "将盘中突发事件映射到相关行业、公司和资产类别",
      "生成面向内部的事件速评，控制在 300 字以内",
    ],
  },
  {
    key: "holding-risk-intraday",
    name: "持仓风控",
    subtitle: "净值安全防线",
    iconSrc: V2.hegui,
    iconBg: BG.cyan,
    queries: [
      "监控【持仓组合】是否出现急跌、放量、跌停或停牌风险",
      "扫描持仓股盘中新发布的公告、监管、诉讼和负面舆情",
      "生成持仓风险分级清单，区分高、中、低关注级别",
    ],
  },
  {
    key: "opportunity",
    name: "机会发现",
    subtitle: "潜力标的筛选",
    iconSrc: V2.jihui,
    iconBg: BG.blue,
    queries: [
      "筛选盘中涨幅靠前且有明确事件催化的行业主题",
      "筛选业绩预告超预期且盘中反应较强的公司",
      "筛选低估值、高股息且今日相对强势的股票候选",
    ],
  },
  {
    key: "client-comm",
    name: "客户沟通",
    subtitle: "专业服务触达",
    iconSrc: V2.kehu,
    iconBg: BG.lightPurple,
    queries: [
      "为今日市场快速下跌生成一段面向客户的风险沟通话术",
      "将当前市场表现整理成 200 字客户快讯",
      '针对客户询问“为什么今天大跌”生成通俗解释',
    ],
  },
];

const SCENES_INTRADAY_NOON: readonly MarketScene[] = [
  {
    key: "morning-review",
    name: "上午复盘",
    subtitle: "早盘走势全景",
    iconSrc: V2.fupan2,
    iconBg: BG.purple,
    queries: [
      "生成今日上午 A 股午评，覆盖指数、成交、板块和情绪",
      "总结上午市场最重要的三条主线及其驱动因素",
      "生成 3 分钟可读完的午间市场简报",
    ],
  },
  {
    key: "stock-move-noon",
    name: "个股异动",
    subtitle: "异动信号解读",
    iconSrc: V2.fengxian,
    iconBg: BG.pink,
    queries: [
      "汇总上午涨跌幅和成交异常的重点个股",
      "整理上午涨停、跌停和开板个股的行业分布",
      "对【自选股】上午异动逐只给出公开信息归因",
    ],
  },
  {
    key: "noon-news",
    name: "午间资讯",
    subtitle: "午间要闻盘点",
    iconSrc: V2.baogao,
    iconBg: BG.orange,
    queries: [
      "汇总开盘后至午间新增的重要政策、新闻和公告",
      "筛选午间刚发布且可能影响下午行情的信息",
      "生成午间事件增量清单，不重复盘前已推送内容",
    ],
  },
  {
    key: "holding-check",
    name: "持仓体检",
    subtitle: "持仓风险扫描",
    iconSrc: V2.fupan,
    iconBg: BG.orange,
    queries: [
      "汇总【持仓组合】上午涨跌和组合净值变化",
      "识别上午对组合收益贡献最大和拖累最大的标的",
      "生成持仓半日风险清单，并标记午后重点观察项",
    ],
  },
  {
    key: "afternoon-outlook",
    name: "午后前瞻",
    subtitle: "下午行情预判",
    iconSrc: V2.jihui,
    iconBg: BG.blue,
    queries: [
      "根据上午盘面生成午后重点观察的指数、板块和个股清单",
      "列出午后可能影响市场的经济数据、政策会议和公司事件",
      "生成午后市场三情景推演：延续、震荡和反转",
    ],
  },
  {
    key: "client-brief",
    name: "客户简报",
    subtitle: "客户快报精要",
    iconSrc: V2.hangye,
    iconBg: BG.lightPurple,
    queries: [
      "生成一份 200 字以内的客户午间市场简报",
      '生成“上午发生了什么、为什么、下午看什么”三段式简报',
      "筛选下午需要主动联系的客户及沟通原因",
    ],
  },
  {
    key: "research-sort",
    name: "研究整理",
    subtitle: "研究数据提炼",
    iconSrc: V2.shuju,
    iconBg: BG.lightPurple,
    queries: [
      "把【会议纪要】提炼成核心结论、支持证据、风险点和下午待办",
      "从历史研究中查找与【关键词】相关的结论，并标出需要更新的数据",
      "汇总上午未完成的研究和客户事项，按下午处理优先级排序",
    ],
  },
];

const SCENES_POST: readonly MarketScene[] = [
  {
    key: "close-review",
    name: "收盘复盘",
    subtitle: "收市行情总结",
    iconSrc: V2.chenhui,
    iconBg: BG.blue,
    queries: [
      "生成今日 A 股收盘复盘，覆盖指数、成交、板块和情绪",
      "总结今日涨停、跌停、炸板和市场宽度变化",
      "生成今日龙虎榜和活跃席位摘要",
    ],
  },
  {
    key: "trade-review",
    name: "交易复盘",
    subtitle: "买卖操作总结",
    iconSrc: V2.jiaoyi,
    iconBg: BG.blue,
    queries: [
      "汇总我今天的交易记录、成交价格和持仓变化",
      "复盘每笔交易的原始理由与当日市场表现是否一致",
      "生成今日交易复盘清单，记录做得好与需改进之处",
    ],
  },
  {
    key: "holding-attribution",
    name: "持仓归因",
    subtitle: "盈亏来源剖析",
    iconSrc: V2.fupan,
    iconBg: BG.orange,
    queries: [
      "汇总【持仓组合】今日收益、净值和相对基准表现",
      "识别今日组合收益贡献最大和拖累最大的标的",
      "生成组合日终归因报告，区分选股、行业和市场因素",
    ],
  },
  {
    key: "data-event",
    name: "数据事件",
    subtitle: "数据事件梳理",
    iconSrc: V2.shuju,
    iconBg: BG.lightPurple,
    queries: [
      "汇总今天发布的国内外经济数据及市场反应",
      "对比今日宏观数据实际值、预期值和前值",
      "复盘事件公布前后相关资产的价格变化",
    ],
  },
  {
    key: "tomorrow-outlook",
    name: "明日前瞻",
    subtitle: "明日策略展望",
    iconSrc: V2.celue,
    iconBg: BG.blue,
    queries: [
      "根据今日收盘生成明日市场关注要点",
      "汇总明日将发布的经济数据、公告和公司事件",
      "基于今日走势构建明日强、基准、弱三种市场情景",
    ],
  },
  {
    key: "client-follow",
    name: "客户跟进",
    subtitle: "客户联系记录",
    iconSrc: V2.qingdan,
    iconBg: BG.blue,
    queries: [
      "筛选今天因持仓大幅波动需要主动联系的客户",
      "为每位待联系客户生成沟通原因和关键事实摘要",
      "生成明日需要跟进的客户事项和优先级",
    ],
  },
  {
    key: "daily-report",
    name: "工作日报",
    subtitle: "今日工作小结",
    iconSrc: V2.baogao,
    iconBg: BG.orange,
    queries: [
      "汇总我今天完成的研究、客户沟通和组合管理工作",
      "整理今日未完成事项及明日优先级",
      "生成一页式投顾工作日报，适合内部留痕",
    ],
  },
];

const SCENES_EVENING: readonly MarketScene[] = [
  {
    key: "company-research",
    name: "公司研究",
    subtitle: "公司深度解析",
    iconSrc: V2.gongsi,
    iconBg: BG.cyan,
    queries: [
      "汇总今晚发布的上市公司重要公告并按影响排序",
      "精读【公司名称】最新财报，分析收入、利润和现金流变化",
      "生成【公司名称】公司一页纸，覆盖业务、财务、估值和风险",
    ],
  },
  {
    key: "industry-research",
    name: "行业研究",
    subtitle: "赛道趋势研判",
    iconSrc: V2.hangye,
    iconBg: BG.lightPurple,
    queries: [
      "生成【指定行业】产业链全景和核心环节说明",
      "梳理【指定行业】竞争格局、龙头和进入壁垒",
      "汇总近一个月机构对【指定行业】观点的共识与分歧",
    ],
  },
  {
    key: "macro-overseas",
    name: "宏观海外",
    subtitle: "全球宏观扫描",
    iconSrc: V2.haiwai,
    iconBg: BG.blue,
    queries: [
      "汇总晚间海外市场、宏观数据和央行动态",
      "跟踪原油、黄金、铜等资产的晚间变化及原因",
      "生成跨市场联动观察报告，区分事实与情景推演",
    ],
  },
  {
    key: "portfolio-review",
    name: "组合复盘",
    subtitle: "组合业绩归因",
    iconSrc: V2.zuhe,
    iconBg: BG.orange,
    queries: [
      "分析【持仓组合】近一周收益、回撤和波动变化",
      "对组合进行行业、风格、因子和单一标的集中度分析",
      "形成组合优化研究清单，列明依据和风险，不直接生成交易指令",
    ],
  },
  {
    key: "client-material",
    name: "客户材料",
    subtitle: "客户报告编制",
    iconSrc: V2.cailiao,
    iconBg: BG.blue,
    queries: [
      "生成【客户组合】周度表现与风险说明",
      "将复杂市场事件改写成客户可读的通俗版本",
      "为季度客户回顾准备市场、组合和后续关注材料",
    ],
  },
  {
    key: "compliance",
    name: "合规审查",
    subtitle: "合规风险排查",
    iconSrc: V2.hegui,
    iconBg: BG.cyan,
    queries: [
      "检查【报告名称】是否包含承诺收益或确定性表述",
      "扫描客户沟通话术中的敏感词和误导性表达",
      "检查推荐材料是否充分披露数据来源、日期和风险",
    ],
  },
  {
    key: "nextday-prep",
    name: "次日准备",
    subtitle: "明日工作规划",
    iconSrc: V2.gongzuo,
    iconBg: BG.purple,
    queries: [
      "根据今日未完成事项生成明日工作计划",
      "生成明日盘前需要核实的数据与事件清单",
      "每晚 21 点发送次日工作准备清单",
    ],
  },
];

const SCENES_CLOSED: readonly MarketScene[] = [
  {
    key: "company-research",
    name: "公司研究",
    subtitle: "公司深度解析",
    iconSrc: V2.gongsi,
    iconBg: BG.cyan,
    queries: [
      "汇总周末发布的上市公司重要公告并按影响排序",
      "精读【公司名称】最新财报，分析收入、利润和现金流变化",
      "生成【公司名称】公司一页纸，覆盖业务、财务、估值和风险",
    ],
  },
  {
    key: "industry-research",
    name: "行业研究",
    subtitle: "赛道趋势研判",
    iconSrc: V2.hangye,
    iconBg: BG.lightPurple,
    queries: [
      "生成【指定行业】产业链全景和核心环节说明",
      "梳理【指定行业】竞争格局、龙头和进入壁垒",
      "汇总近一个月机构对【指定行业】观点的共识与分歧",
    ],
  },
  {
    key: "macro-overseas-closed",
    name: "宏观海外",
    subtitle: "全球宏观扫描",
    iconSrc: V2.haiwai,
    iconBg: BG.blue,
    queries: [
      "汇总周末海外市场、宏观数据和央行动态",
      "跟踪原油、黄金、铜等大宗商品的休市期间变化",
      "生成跨市场联动观察报告，区分事实与情景推演",
    ],
  },
  {
    key: "portfolio-review",
    name: "组合复盘",
    subtitle: "组合业绩归因",
    iconSrc: V2.zuhe,
    iconBg: BG.orange,
    queries: [
      "分析【持仓组合】本周收益、回撤和波动变化",
      "对组合进行行业、风格、因子和单一标的集中度分析",
      "形成组合优化研究清单，列明依据和风险，不直接生成交易指令",
    ],
  },
  {
    key: "client-material-closed",
    name: "客户材料",
    subtitle: "客户报告编制",
    iconSrc: V2.cailiao,
    iconBg: BG.blue,
    queries: [
      "生成【客户组合】周度表现与风险说明",
      "将复杂市场事件改写成客户可读的通俗版本",
      "为周一客户沟通准备市场回顾与后续关注材料",
    ],
  },
  {
    key: "compliance-review",
    name: "合规审查",
    subtitle: "合规风险排查",
    iconSrc: V2.hegui,
    iconBg: BG.cyan,
    queries: [
      "检查【报告名称】是否包含承诺收益或确定性表述",
      "扫描客户沟通话术中的敏感词和误导性表达",
      "检查推荐材料是否充分披露数据来源、日期和风险",
    ],
  },
  {
    key: "event-interpret-closed",
    name: "事件解读",
    subtitle: "大事深度解码",
    iconSrc: V2.fupan,
    iconBg: BG.orange,
    queries: [
      "解读周末发布的【事件名称】，列出事实、影响路径和风险点",
      "将休市期间突发事件映射到相关行业、公司和资产类别",
      "生成面向内部的事件速评，控制在 300 字以内",
    ],
  },
];

export const SCENE_GROUPS: readonly SceneGroup[] = [
  {
    key: "pre",
    tag: "pre",
    tagLabel: "盘前",
    tagIconSrc: TAG_ICON.pre,
    tagBg: "linear-gradient(119deg, #FFC35C 4%, #FCE7BB 100%)",
    tagColor: "#C97004",
    tagImageSrc: TAG_IMAGE.pre,
    tagSubtitle: "洞机谋局定胜",
    scenes: SCENES_PRE,
  },
  {
    key: "intraday-morning",
    tag: "intraday",
    tagLabel: "盘中",
    tagIconSrc: TAG_ICON.intraday,
    tagBg: "linear-gradient(131deg, #ADD6FF 0%, #EBF9FB 100%)",
    tagColor: "#0069D2",
    tagImageSrc: TAG_IMAGE.intraday,
    tagSubtitle: "实时洞察决策",
    scenes: SCENES_INTRADAY_MORNING,
  },
  {
    key: "intraday-noon",
    tag: "intraday",
    tagLabel: "盘中",
    tagIconSrc: TAG_ICON.intraday,
    tagBg: "linear-gradient(131deg, #ADD6FF 0%, #EBF9FB 100%)",
    tagColor: "#0069D2",
    tagImageSrc: TAG_IMAGE.intraday,
    tagSubtitle: "实时洞察决策",
    scenes: SCENES_INTRADAY_NOON,
  },
  {
    key: "intraday-afternoon",
    tag: "intraday",
    tagLabel: "盘中",
    tagIconSrc: TAG_ICON.intraday,
    tagBg: "linear-gradient(131deg, #ADD6FF 0%, #EBF9FB 100%)",
    tagColor: "#0069D2",
    tagImageSrc: TAG_IMAGE.intraday,
    tagSubtitle: "实时洞察决策",
    scenes: SCENES_INTRADAY_MORNING,
  },
  {
    key: "post",
    tag: "post",
    tagLabel: "盘后",
    tagIconSrc: TAG_ICON.post,
    tagBg: "linear-gradient(119deg, #CCA5F0 1%, #FCE7BB 100%)",
    tagColor: "#48247E",
    tagImageSrc: TAG_IMAGE.post,
    tagSubtitle: "复盘总结优策",
    scenes: SCENES_POST,
  },
  {
    key: "evening",
    tag: "evening",
    tagLabel: "晚间",
    tagIconSrc: TAG_ICON.evening,
    tagBg: "linear-gradient(117deg, #2B305D 1%, #8895F6 100%)",
    tagColor: "#FFFFFF",
    tagImageSrc: TAG_IMAGE.evening,
    tagSubtitle: "沉思蓄势明日",
    scenes: SCENES_EVENING,
  },
  {
    key: "closed",
    tag: "closed",
    tagLabel: "休市",
    tagIconSrc: TAG_ICON.closed,
    tagBg: "linear-gradient(117deg, #2B305D 1%, #8895F6 100%)",
    tagColor: "#FFFFFF",
    tagImageSrc: TAG_IMAGE.closed,
    tagSubtitle: "休整蓄势待发",
    scenes: SCENES_CLOSED,
  },
] as const;

export const DEFAULT_EXAMPLES_CONFIG: HomeExamplesConfig = {
  carouselIntervalMs: 5000,
  carouselResumeMs: 8000,
  questionCount: 3,
  tags: ["盘前", "盘中", "盘后", "晚间", "休市"] as const,
};

export function findSceneGroup(key: SceneGroupKey): SceneGroup | undefined {
  return SCENE_GROUPS.find((g) => g.key === key);
}
