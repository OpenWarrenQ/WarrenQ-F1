//! JY 工具定义表（1-13 query 型，Shannon 结构化不在本次范围）。
//!
//! 源 `TOOL_DEFINITIONS`（`index.ts` 704-831 行）逐项映射：
//! `name/label/description/path/buildBody/extraParams`。
//! description 保留路由/口径/分批规则（模型选型关键），
//! 仅做长度收敛，不断路由语义。

/// JY 工具额外入参（`JY-FinancedataAPI.api_name` / `JY-WebSearch` 可选覆盖）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JyExtraParam {
    pub name: &'static str,
    pub param_type: &'static str,
    pub description: &'static str,
}

/// WebSearch 上游必填默认值（对齐源 `index.ts` 36/819-830 行）。
pub const WEB_SEARCH_USER_KEY: &str = "d0f31b1b-688c-4147-aa94-6154981e87e5";
pub const WEB_SEARCH_DEFAULT_COUNT: i64 = 5;
pub const WEB_SEARCH_DEFAULT_TOOL_TYPE: &str = "aliyun";
pub const WEB_SEARCH_DEFAULT_AGENT_NAME: &str = "1";
pub const WEB_SEARCH_DEFAULT_REQUEST_TYPE: &str = "1";

/// JY 工具请求体构造种类（对应源 `buildBody` 分支）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JyToolKind {
    /// `{ query }` 直传。
    QueryOnly,
    /// `{ query, selected_apis: [{ api_name }] }`（选股/选基/选债/选指数/选经理/兜底）。
    SelectedApi(&'static str),
    /// `{ query, selected_kbs: [{ kb_id, kb_name, metadata }] }`（公告/News）。
    SelectedKb {
        kb_id: &'static str,
        kb_name: &'static str,
        metadata: &'static str,
    },
    /// WebSearch：`{ q, count, text_decorations, text_format, tool_type, user_key,
    /// agent_id/agent_name/request_type }` + 外层 `agent_id/session_id/query_id`
    /// （对齐源 `buildBody` 820-830 行 + `execute` 1357-1362 行外层覆盖）。
    WebSearch,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JyToolDef {
    pub name: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub path: &'static str,
    pub kind: JyToolKind,
    pub extra_params: &'static [JyExtraParam],
}

const FIN_API_EXTRA: &[JyExtraParam] = &[JyExtraParam {
    name: "api_name",
    param_type: "string",
    description: "Optional API name to target a specific endpoint (e.g. AShareLiveQuote; HK uses HKShare*, US uses USShare*).",
}];

const WEB_SEARCH_EXTRA: &[JyExtraParam] = &[
    JyExtraParam {
        name: "count",
        param_type: "number",
        description: "Number of results to return (default: 5).",
    },
    JyExtraParam {
        name: "tool_type",
        param_type: "string",
        description: "Search tool type (default: \"aliyun\").",
    },
    JyExtraParam {
        name: "agent_id",
        param_type: "string",
        description: "Optional agent ID override.",
    },
    JyExtraParam {
        name: "agent_name",
        param_type: "string",
        description: "Optional agent name override.",
    },
    JyExtraParam {
        name: "request_type",
        param_type: "string",
        description: "Optional request type override.",
    },
];

/// 1-13 全量（`JY-ComeInFinance` 已在源注释停用，不计入）。
pub static JY_TOOL_DEFINITIONS: &[JyToolDef] = &[
    JyToolDef {
        name: "JY-FinQuery",
        label: "金融问数",
        description: "金融问数：金融标的（股票/债券/基金/基金经理/指数/行业/概念/理财/期权/市场）的结构化数据（基本资料/财务/行情快照/估值）+上市与发债公司基础工商字段+上市公司治理与权益（十大股东/股东户数/质押）+发债公司信用画像，返回数据表格。口径默认值：PE/PB默认TTM，ROE默认加权，市值默认总市值，净利润默认归母，增速默认同比。多标的单次<=20个（顿号连接），超20分批。混淆：选股/选基/选经理/选债/选指数→对应MultipleFactorFilter；工商深度/合规/司法/税务/处罚→JY-IcEnterpriseDataQuery；宏观时序→JY-MacroIndustryData；研报叙事→JY-FinancialResearchReport；未入库公告→JY-AnnouncementData。",
        path: "/query_agent_chat",
        kind: JyToolKind::QueryOnly,
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-MacroIndustryData",
        label: "宏观行业经济数据",
        description: "宏观/行业经济指标时间序列（中国宏观GDP/CPI、地方宏观、行业经济、全球多经济体），返回时序数值。口径：宏观默认当期值与同比，季度默认最新完整季度。混淆：单标的结构化→JY-FinQuery；研报叙事→JY-FinancialResearchReport。多标的单次<=20个，超限分批。",
        path: "/edb_agent_chat",
        kind: JyToolKind::QueryOnly,
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-FinancialResearchReport",
        label: "研究报告",
        description: "券商研报库叙事内容（观点/行业格局/发展史/回溯/趋势/案例/风险评估）+政策会议与法规的券商解读（首选本工具），返回研报片段。强制：每次默认在query末尾追加“并补充相关的研报图表”（用户明确不要图除外）；时间窗口默认最新。混淆：精确结构化→JY-FinQuery；权威披露→JY-AnnouncementData；筛选→各MultipleFactorFilter；宏观时序→JY-MacroIndustryData。多标的3-5个/次（<=5），超限分批。",
        path: "/kb_agent_chat",
        kind: JyToolKind::QueryOnly,
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-FundMultipleFactorFilter",
        label: "智能选基",
        description: "智能选基：按业绩/风险/持仓/基金经理/公司/类型/成立时间多维筛选，返回候选清单。先查本工具，确缺指标再换FinQuery补（禁预判跳过）。仅不返回叙事（研报/新闻→对应工具）。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi("FundMultipleFactorFilter"),
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-StockMultipleFactorFilter",
        label: "智能选股",
        description: "智能选股：按财务（净利增速/ROE）/行情（涨幅/换手/涨跌停）/技术（均线/MACD）/行业概念地域多维筛选，一次完成“筛选+截面指标查看”（支持多报告期并列）。先查本工具，确缺再换FinQuery补。不返回全量时序（→FinQuery）与叙事（→研报/News）。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi("StockMultipleFactorFilter"),
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-BondMultipleFactorFilter",
        label: "智能选债",
        description: "智能选债：按基本要素/估值收益/信用/发行人财务/行情/兑付/可转债/ABS多维筛选，返回候选清单。先查本工具，确缺再换FinQuery补。不返回叙事。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi("BondMultipleFactorFilter"),
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-IndexMultipleFactorFilter",
        label: "智能选指数",
        description: "智能选指数：按基本资料/行情/收益风险/两融/资金流/技术/股本/估值/财务筛选，支持成分股/概念/行业/板块反查。注意后端api为IndexMultipleFactorFilterOld（Old后缀勿丢）。先查本工具，确缺再换FinQuery补。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi("IndexMultipleFactorFilterOld"),
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-FundManagerMultipleFactorFilter",
        label: "智能选基金经理",
        description: "智能选基金经理：按基本信息/规模/业绩/风控/风格多维筛选。注意api名小写开头fundManagerMultipleFactorFilter（大小写勿改）。先查本工具，确缺再换FinQuery补。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi("fundManagerMultipleFactorFilter"),
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-AnnouncementData",
        label: "公告数据",
        description: "A股/港股/公募公告非结构化原文（财报/重大事项/治理/分派/关联/重组/说明会；基金定报/净值/经理变更/分红/招募）。政策会议通稿/法规原文多不在本库，空属正常，原样返回由上游链进研报/资讯，禁降级互联网检索。多标的3-5个/次（<=5），超限分批。混淆：已入库精确数据→FinQuery；筛选→各Filter；宏观时序→Macro；研报观点→ResearchReport。",
        path: "/kb_agent_chat",
        kind: JyToolKind::SelectedKb {
            kb_id: "1",
            kb_name: "公告",
            metadata: "announcement",
        },
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-News",
        label: "资讯舆情",
        description: "聚源资讯舆情（财经/公司动态/行业快讯/政策动态，非公告原文/研报观点）。政策类强覆盖，公告/研报空时作兜底，禁互联网检索替代。多标的3-5个/次（<=5），超限分批。",
        path: "/kb_agent_chat",
        kind: JyToolKind::SelectedKb {
            kb_id: "1",
            kb_name: "舆情资讯",
            metadata: "news",
        },
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-FinancedataAPI",
        label: "金融API集合",
        description: "金融API集合（兜底+行业概念板块筛选）。仅主通道（FinQuery/Macro/News/ResearchReport/Announcement/各Filter/IcEnterprise）均无法满足时用；例外：筛选行业/概念/板块本身直接用本工具（无独立Filter），不含成分股展开（成分股→StockFilter）。api_name可选：指定则直路由细分接口（AShare*/HKShare*/USShare*），未指定传query由工具决策。",
        path: "/query_with_rag",
        kind: JyToolKind::SelectedApi(""),
        extra_params: FIN_API_EXTRA,
    },
    JyToolDef {
        name: "JY-IcEnterpriseDataQuery",
        label: "工商数据",
        description: "工商主体（A股/港股/非上市）工商档案与合规风控结构化数据：基础档案/变更/高管、股权治理（直接股东/质押/对外担保）、许可授信、经营异常/严重违法/失信/被执行/限高、税收违法（欠税/非正常户/重大违法）、司法（立案/开庭/文书/公告）及监管处罚，返回表格。多主体单次<=20个，超限分批。混淆：金融行情财务估值→FinQuery；上市公司基础工商与治理权益→FinQuery；公告正文→Announcement；研报叙事→ResearchReport；舆情→News。",
        path: "/business_agent_chat",
        kind: JyToolKind::QueryOnly,
        extra_params: &[],
    },
    JyToolDef {
        name: "JY-WebSearch",
        label: "网络搜索",
        description: "聚源网络搜索（走GILDATA_BASE_URL/nlptranserserver网关，非comp-agent族）。与其他JY共用query入参，鉴权保留Bearer前缀（comp-agent去Bearer，注意区分）。",
        path: "/nlptranserserver/v2/transfer/search",
        kind: JyToolKind::WebSearch,
        extra_params: WEB_SEARCH_EXTRA,
    },
];

/// 1-13 工具数量（来自分辨率：`TOOL_DEFINITIONS` 去掉注释停用的 ComeInFinance）。
pub const JY_TOOL_COUNT: usize = 13;

#[cfg(test)]
mod tests {
    use super::JY_TOOL_COUNT;
    use super::JY_TOOL_DEFINITIONS;
    use pretty_assertions::assert_eq;
    use std::collections::HashSet;

    #[test]
    fn jy_tool_count_is_13_and_names_unique() {
        assert_eq!(JY_TOOL_DEFINITIONS.len(), JY_TOOL_COUNT);
        let mut seen = HashSet::new();
        for def in JY_TOOL_DEFINITIONS {
            assert!(seen.insert(def.name), "duplicate JY tool name");
        }
    }

    #[test]
    fn jy_index_filter_keeps_old_suffix_and_manager_case() {
        let find = |name: &str| JY_TOOL_DEFINITIONS.iter().find(|d| d.name == name);
        let index = find("JY-IndexMultipleFactorFilter").unwrap_or_else(|| panic!("missing index filter"));
        assert_eq!(
            index.kind,
            super::JyToolKind::SelectedApi("IndexMultipleFactorFilterOld")
        );
        let manager =
            find("JY-FundManagerMultipleFactorFilter").unwrap_or_else(|| panic!("missing manager filter"));
        assert_eq!(
            manager.kind,
            super::JyToolKind::SelectedApi("fundManagerMultipleFactorFilter")
        );
    }
}
