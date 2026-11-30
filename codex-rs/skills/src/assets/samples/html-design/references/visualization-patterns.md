# Visualization patterns

Read when a report needs full charts beyond the inline trends in the mixed-data example. Select from the actual data and reader question, not novelty. These are patterns, not a checklist requiring every chart in every report.

| Data / question | Preferred chart | Key requirements |
| --- | --- | --- |
| Per-entity history in a table | Inline line/area or signed mini columns | Stable size, date range, units, endpoint and text values |
| Price, NAV, operating indicator over time | Full line/area chart | Date axis, units, clear scale, benchmark if supplied |
| OHLC price history | Candlestick, with separate volume pane if present | Real open/high/low/close values; never infer candles from closes |
| Period volume, turnover, orders or revenue | Vertical columns | Zero baseline, chronological periods, exact values |
| Category ranking or cross-entity comparison | Sorted horizontal bars or dots | Shared scale, labels, value annotations; preserve meaningful order when unsorted |
| Positive/negative contribution or funds flow | Diverging bars | True zero centre and signed values; common scale |
| Actual vs target or benchmark | Bullet chart or grouped bars | Explicit target, consistent units and period |
| Composition over entities/time | Stacked bars; 100% stacks for proportions | Components reconcile with totals; label the denominator |
| Few stable parts of a total | Donut with visible labels or stacked bar | Positive values, whole defined, avoid many tiny slices |
| Sector x period, asset x metric, calendar intensity | Heatmap | Numeric colour legend, row/column labels, missing distinct from zero |
| Metric distributions | Histogram or box plot | Sufficient observations, defined bins/statistics; never invent quartiles |
| Relationship between two variables | Scatter plot | Units on both axes; label outliers; correlation is not causation |
| Starting value plus contributions to ending value | Waterfall | Contributions reconcile; retain signs and endpoints |
| Many comparable histories | Small multiples | Consistent period and comparable scales or disclosed normalization |
| Events associated with a series | Annotated trend plus event list | Real dates, sparse readable annotations, no implied unsupported causality |

## Heatmap semantics

Use a sequential scale for nonnegative intensity and a diverging scale with an explicit midpoint for signed values. Missing is a separate muted state, never zero. Metrics with unlike units need separate scales or explicit normalization; do not compare raw valuation multiples, percentages and currencies on one colour scale. Show important values inside cells when readable and preserve a text/table alternative.

## Full chart layout

Use a full-width section or an unframed grid area with a concise title, period/unit/source and an adjacent takeaway. Typical desktop plot height is 280-380px; keep roughly 220-300px on mobile when legibility permits. Size to label density rather than shrinking a desktop bitmap.

Avoid crowding many series into one plot; use small multiples, a meaningful subset with visible selection, or separate charts. Do not hide the sole important series initially. Different units generally need separate panels rather than an unexplained dual axis.

Full browser charts must support hover/touch inspection of exact values, date/category and units. Multiple series have working legend toggles; longer histories have usable zoom where helpful. Heatmap inspection shows both dimensions. Exact values and interpretation also remain available without hover. Use [interactive charts](interactive-charts.md); normal report generation does not start a browser/screenshot loop.

## Implementation choice

Reuse a project's existing chart library. Otherwise use the skill's bundled ECharts engine and fixed inline-charts packer. This produces one offline-capable HTML with no per-report CDN/package download and no custom chart-generator script.

Inline mini trends can use SVG; compact comparison bars can use CSS with visible values. Full-size static-only charts are reserved for explicit static/print output or a disclosed runtime restriction. Preserve charts and exact-value fallback under those restrictions, and do not claim interactive inspection when it is absent.

Keep datasets separate from rendering configuration so repeated entities share code. Serialize structured data safely: never concatenate unescaped names into HTML or script. Preserve time spacing, missing values, units and source metadata. Avoid smoothing that invents extrema or silently distorts financial trajectories.

## Expected compositions

- Holdings report with histories: quote table with a trend in every eligible row; full portfolio/benchmark chart when actual portfolio data exists; contribution bars; sector/period heatmap only when such a matrix exists. No invented portfolio returns from an unweighted watchlist.
- Operations report: service table with per-row trends; full traffic/latency chart; issue ranking bars; service/day heatmap where observations support it.
- Company report: quarterly revenue/profit chart; segment mix; cash-flow bridge when contributions reconcile; precise financial table with mini trends on historical rows.

These examples illustrate coverage, not mandatory domain templates. Available data determines what is drawn.
