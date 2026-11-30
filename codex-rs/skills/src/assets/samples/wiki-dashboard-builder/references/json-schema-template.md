# Dashboard JSON Schema 通用模板

> 用于根据 Wiki 主题适配的 JSON 数据结构模板。标注 `*` 为必填字段，`~` 为动态字段。

---

## 顶层结构

```json
{
  "_wiki_name": "* Wiki 目录名",
  "_as_of": "* 数据截止日期 YYYY-MM-DD",
  "_topic_type": "company | industry | concept | macro",
  "header": { ... },
  "kpi": [ ... ],
  "body_blocks": [ ... ],
  "events": [ ... ],
  "opinions": [ ... ],
  "risks": [ ... ],
  "references": [ ... ]
}
```

---

## 字段定义

### 1. header · 头部摘要

```json
{
  "title": "* 标题（公司名/行业名/概念名）",
  "tickers": ["* 代码1", "代码2"],
  "tags": ["* 标签1", "标签2。如果包含市值，标注 dynamic: true"],
  "summary": "* 一句话描述（50字以内）"
}
```

### 2. kpi · 核心指标行（4-8 个卡片，按需增减）

```json
[
  {
    "label": "* 卡片标签（从 Wiki 指标名直接取）",
    "value": "* 值（含单位）",
    "sub": "副文本（同比/环比/排名/备注）",
    "trend": "up | down | flat",
    "dynamic": false
  },
  {
    "label": "* 另一个指标",
    "value": "* 值",
    "sub": "副文本",
    "trend": "up | down | flat",
    "dynamic": false
  }
]
```

**规则**：
- **公司主题**：前 4 个为静态（营收/利润/毛利率/ROE），后 2 个为动态（PE/目标价上行）
- **宏观主题**：全部为静态（GDP 增速 / CPI / PMI / M2 增速 / 失业率 等），`dynamic: false`
- **行业主题**：行业总量指标为静态，龙头个股指标可选动态
- **概念主题**：通常无高频动态指标，全部静态
- `dynamic: true` 的卡片数量取决于主题类型——不是所有看板都需要行情刷新

### 3. body_blocks · 主体内容块

```json
[
  {
    "id": "* 区块ID（从 Wiki 实际内容派生，如 gdp_trend, policy_timeline, sector_breakdown）",
    "title": "* 区块标题",
    "chart_type": "none | bar | line | doughnut | scatter",
    "chart_data": {},
    "tables": [],
    "insight_text": "核心洞察文本。如含动态字段，使用 {dynamic_xxx} 占位",
    "dynamic_fields": []
  }
]
```

**区块设计原则**：不要套用公司模板的字段名。从数据特征出发：

| 你看到的数据形态 | 适合的区块图表 |
|-----------------|-------------|
| 多期对比数值序列 | 折线图/柱状图 + 附表 |
| 分组比例/份额数据 | 甜甜圈/堆叠条 + 卡片描述 |
| 多实体 × 二维指标 | 散点图 + 排名表 |
| 分层/分级结构描述 | 卡片组/阶梯展示 |
| 带状态的风险/机会 | 状态标签卡片（红/黄/绿） |
| 纯定性分析文字 | 卡片组/列表/标签云 |

区块 ID 和标题直接从 Wiki 内容生成——Wiki 里叫"GDP 增速"，区块 ID 就是 `gdp_growth`，标题就是"GDP 增速趋势"。

### 4. events · 事件/催化时间线

```json
[
  {
    "date": "* YYYY-MM-DD",
    "title": "* 事件标题",
    "category": "* 从 Wiki 实际内容取（如 货币政策 | 财政政策 | 数据发布 | 地缘 | 产业政策）",
    "summary": "* 摘要（80字以内）",
    "impact": "positive | negative | neutral",
    "badge_class": "* CSS 类名，从 category 映射（如 badge-policy, badge-data, badge-geo）"
  }
]
```

按日期降序。`category` 和 `badge_class` 从 Wiki 实际事件类型派生，不预设固定枚举。

### 5. opinions · 观点/研判

```json
[
  {
    "title": "* 观点标题",
    "confidence": "*/10 or 高/中/低",
    "logic": ["逻辑1", "逻辑2", "逻辑3"],
    "risks": ["反方视角/风险"],
    "verification": "验证记录或数据来源",
    "dynamic_refs": []
  }
]
```

`dynamic_refs` 标注该观点中引用的动态字段路径（如有）。无动态引用则为空数组。

### 6. risks · 风险矩阵

```json
[
  {
    "name": "* 风险名称",
    "level": "high | medium | low",
    "probability": "高 | 中 | 低",
    "description": "* 描述",
    "mitigation": "应对措施",
    "status": "monitoring | escalating | easing"
  }
]
```

### 7. references · 数据来源

```json
{
  "broker_consensus": {
    "coverage": "覆盖券商数量与评级分布",
    "target_price_high": 0,
    "target_price_low": 0,
    "target_price_mean": 0
  },
  "sources": ["来源1 · 日期", "来源2 · 日期"]
}
```

---

## 动态字段标注

在 JSON 中，动态字段必须在 `dynamic_fields` 数组中列出字段路径。Renderer 读取此数组，知道哪些值写占位、哪些值写真实数据。

```json
{
  "_dynamic_fields": [
    "header.tags[市值]",
    "kpi[4].value",
    "kpi[5].sub",
    "body_blocks[consensus].insight_text",
    "body_blocks[peers].chart_data.catl_pe"
  ]
}
```

---

## 适配指南

根据 `_topic_type` 调整区块结构：

- **company**：使用完整 17 区块结构
- **industry**：去掉 `peers` 中个股散点，改为行业集中度/CR5；去掉一致预期
- **concept**：聚焦概念映射、受益标的、催化事件时间线
- **macro**：去掉同业对比，增加跨期对比和预测区间