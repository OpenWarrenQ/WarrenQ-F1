# Data display

| Question | Form |
| --- | --- |
| Exact values? | Table with aligned numbers, units and useful status columns |
| Entity comparison? | Ranked bars/dots with shared scale and exact values |
| Change over time? | Line/mini trend from comparable observations |
| Composition? | Stacked bars or a few labelled segments |
| Current state? | Short semantic tag beside the entity/value |
| What needs attention? | Prioritized subject, level, trigger, impact and evidence |

Use available data to determine visual coverage, with no arbitrary chart-count quota. Each temporal/comparison section should have a data-bearing graphic when the data supports it. Repeat patterns for comparable entities. A report with plentiful series and comparisons must not collapse into prose, tags and exact-value tables only.

Choose the smallest form that answers the comparison: a labelled table bar may suffice for counts; selected complex evidence may need a full chart. Do not turn every short field into a card. For old/new ranges preserve both endpoints and units; do not silently replace ranges with midpoints. Preserve each dated observation and event reference when reformatting, including nonconsecutive dates and missing periods. An upstream conflict is a labelled source issue, not permission to invent dates, values or citations. Event lists state chronological or stage order and distinguish completed from upcoming events. Signed bars need a meaningful zero baseline, or an explicit absolute-magnitude encoding with signs; decorative fill strips without dates/scale do not satisfy trend coverage.

## Trends

Draw supplied usable time series by default, including supporting series, not only those tied to the headline conclusion. A usable trend has at least three finite, comparable, time-ordered observations; prefer longer history when available. Two observations support a slope/delta visual, and one supports a value/status rather than a fabricated line. Preserve time spacing or disclose ordinal spacing. Never invent history or connect unrelated categories. Missing intervals remain gaps unless explicitly handled.

### Tables with history

- Add a clearly labelled trend column to entity tables when historical values are supplied. Render a mini chart for each eligible visible row, not only selected favourites or the first row. Examples: price/NAV, turnover, funds flow, revenue, response time, volume or utilization histories.
- A typical row combines entity name, latest value, period change, a 96-160px by 28-44px mini chart, and 1-3 relevant tags. Adapt dimensions to density; do not use a fixed column layout that overflows the page.
- Keep exact latest/start or min/max values and a shared period/unit label. Use a final-point marker and an accessible series name. Hover details are optional; essential values remain available to keyboard, touch and no-JS readers.
- Where several metrics have history, prioritize the main metric in the table and place other meaningful trends in entity detail or small multiples. Do not drop all other histories merely because one trend column exists.
- Use a real sign-aware zero baseline for signed flow bars. Use common scales or clearly labelled normalization for cross-entity magnitude comparison. Independently scaled sparklines show shape only.
- Rows without usable history show an honest missing/insufficient-data state. Constant series draw a flat line. Missing dates must not be quietly compressed or connected as continuous observations.
- Large tables may paginate or generate inline SVG from structured arrays; all rendered eligible rows retain trend access. Do not duplicate large chart configuration objects per row.

### Full-size charts

- Main temporal sections use a readable full chart as the main evidence: axes, date range, units, benchmark and meaningful annotations when supplied. A tiny sparkline alone is insufficient when readers need to inspect absolute levels, dates or turning points.
- Use line/area charts for trajectories, columns for period totals, grouped/stacked bars for comparison/composition, and heatmaps for meaningful two-dimensional matrices. Additional patterns are in [visualization patterns](visualization-patterns.md).
- When table precision and chart interpretation serve different tasks, showing both is appropriate. Repeating identical large charts without an additional purpose is not.

Mini charts need stable dimensions, text summary, units/period/source and an accessible name. Independently scaled lines show shape only; share scales for magnitude comparison. Handle constant and insufficient series. See [working example](../assets/mixed-data.html).

### Coverage exceptions

Valid reasons to omit: insufficient or incomparable observations; an identical series already visible nearby in an equivalent form; an explicit delivery constraint; or a concrete performance/rendering limit addressed with another graphic or accessible table. Existing prose, optional chart wording, library absence, and a single decorative example chart are not omission reasons. Keep any necessary exception in the internal build summary, without asking routine questions or adding verification rounds.

## Tags

Use 1-3 meaningful tags per entity/decision row, normally 2-6 Chinese characters or a short phrase. Put beside names, in status columns and before decision subjects. Explanations stay nearby, not inside long pills.

Use supplied assessments or classifications with explicit criteria. Do not infer risk/confidence from appearance or price direction. Missing data can be labelled missing without inventing low confidence.

Consistent roles: neutral category, positive outcome, warning, risk, missing data. Always retain text. Distinguish price direction from favourable outcomes. Static tags have no fake click affordance.

## Comparisons and layout

Bars share a declared scale. Signed values use a real zero baseline and visible signs. Progress requires a known target. Table overflow stays local on mobile, retaining entity identity and key fields.

Same-column prose uses its owning column's available width. Reading containers, data sections and deliberate multi-column comparisons may coexist; do not introduce a global paragraph width cap. See [layout boundaries](layout-boundaries.md). Full charts serve major questions; mini charts support repeated inline comparisons. Preserve sources, units, periods and qualifying facts.
