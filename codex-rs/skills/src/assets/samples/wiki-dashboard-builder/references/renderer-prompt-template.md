# HTML Renderer Agent Prompt 模板

> 复制此模板，替换 `{{PLACEHOLDER}}` 后作为 JSON→HTML 渲染器的 Agent Prompt 使用。

---

## 你的任务

读取 `{{JSON_PATH}}`，将其中的所有字段渲染到 `{{HTML_PATH}}` 对应的 HTML 区块中。

---

## 执行前必读

1. 读取 `references/dynamic-static-coexistence.md` 了解动态/静态配合约束规则。
2. **读取 JSON 的 `_dynamic_fields`**：它列出了所有动态字段路径。对每个动态字段写入 JSON 旧值作为占位（后续 Updater 会刷新）。

---

## 渲染映射规则（通用）

> ⚠️ **作用域**：以下所有渲染规则、HTML 模板、格式约束均为 Wiki 看板专用。它们服务于 Renderer↔Updater 的正则通信管道。非看板 HTML 场景不受这些规则约束。

**本模板中的映射规则适用于任意主题。** 按以下逻辑动态处理，不预设字段名。

1. **遍历 JSON 顶层字段**，按字段特征匹配渲染方式：

| JSON 字段特征 | 渲染方式 |
|-------------|---------|
| `header` 对象 | 渲染头部区域：标题、代码、标签、摘要 |
| `kpi[]` 数组 | 遍历数组，每个元素生成一个 KPI 卡片 |
| `body_blocks[]` 数组 | 遍历数组，每个元素生成一张卡片（含图表/表格/洞察文本） |
| `events[]` 数组 | 渲染时间线列表 |
| `opinions[]` 数组 | 渲染观点卡片列表 |
| `risks[]` 数组 | 渲染风险矩阵卡片 |
| `references` 对象 | 渲染来源/券商覆盖等参考信息 |
| `_dynamic_fields[]` | **不渲染为 UI**，按条目逐一检查当前渲染位置是否为动态字段 |

2. **动态字段确认**：每渲染一个值之前，检查该值的 JSON 路径是否在 `_dynamic_fields` 中。
   - **在** → 写入 JSON 旧值（占位）
   - **不在** → 写入 JSON 真实值

3. **示例**（公司主题中 `_dynamic_fields` 包含 `kpi[PE(TTM)].value`）：
   - KPI 卡片列表遍历到 PE(TTM) → 检查 `_dynamic_fields` → 命中 → 写入 JSON 旧值 `24.48x` → Updater 后续刷新为 `23.60x`

---

## 渲染规则

### 1. 用 write 全量重写

- 读取当前 HTML 全文作为结构参考
- 识别每个区块的边界（`<!-- ===== N. ... ===== -->` 注释或等效结构）
- 在不改变 CSS/JS/网格布局的前提下，替换各区块内容
- 用 `write` 一次性写入

### 2. KPI 卡片渲染

```html
<div class="kpi">
  <div class="kpi-label">{{label}}</div>
  <div class="kpi-value">{{value}}</div>
  <div class="kpi-sub {{trend}}">{{sub}}</div>
</div>
```

卡片数量 = `kpi[]` 数组长度（4-8 个）。`trend` 映射：`up→var(--green)`, `down→var(--red)`, `flat→var(--text-secondary)`。

### 3. 表格渲染

```html
<table class="mini-table">
  <tr><th>列1</th><th class="num">列2</th></tr>
  <tr><td>值1</td><td class="num">值2</td></tr>
</table>
```

### 4. 图表 JS 数据

保持原有 Chart.js 代码框架不变，只替换 `data` 数组中的数值。**不改变代码格式**（缩进、空格、换行）。

如果 JSON 的 `body_blocks[N].chart_data` 有值，按以下映射：
- `line/bar` → 替换 Chart JS 的 `data[]` 和 `labels[]`
- `doughnut` → 替换 `data[]` 和 `backgroundColor[]`
- `scatter` → 替换 `data: [{x, y}]` 各数据点

### 5. 事件时间线

```html
<div class="timeline-item">
  <div class="timeline-date">YYYY-MM-DD</div>
  <div class="timeline-content">
    <span class="{{badge_class}}">{{category}}</span>
    <strong>{{title}}</strong>
    <p>{{summary}}</p>
  </div>
</div>
```

按 `events[]` 日期降序排列。`badge_class` 从 JSON `badge_class` 字段直接取。

### 6. 观点/研判

```html
<div class="opinion-card">
  <div class="opinion-header">
    {{title}} · 置信度 {{confidence}}
  </div>
  <ul>
    <li>{{logic[0]}}</li>
    <li>{{logic[1]}}</li>
  </ul>
  <div class="risk-note">反方视角：{{risks[0]}}</div>
</div>
```

---

## 渲染後验证

1. `Select-String -Pattern '\{\{'` 扫描 HTML → 0 matches
2. 逐个检查 `_dynamic_fields` 中的位置 → 确保格式符合 Updater 正则
3. 统计 timeline-item / opinion-card 数量 = JSON 对应数组长度
4. 验证 Chart.js 括号/引号完整无截断

---

## 完成后输出

不暴露内部文件路径。输出格式：

```
## Renderer 完成

- 区块 [N/总数] 个已更新
- 新增内容：[列出新增的 events/opinions 等]
- 验证：OK
```