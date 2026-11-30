# Interactive report charts

Full-size charts in browser reports default to working interaction, not static SVG. Mini trends can stay lightweight SVG (an accessible title/text is sufficient). Only explicit static/print output or a disclosed runtime restriction justifies static-only full charts.

- Lines/columns: hover and touch/click show date/category, series, exact value and unit; axes expose a pointer.
- Multiple series: clickable legend changes visibility. Long histories get zoom/period selection; short series do not need extra controls.
- Heatmaps: point inspection shows both dimensions and the value; retain the colour scale.
- Preserve numerical summaries/table fallback. Essential information must survive no-JS use. Keyboard focus on the bundled chart supports left/right, Home/End and Escape.

## Reuse the bundled engine

ECharts is shipped locally in assets/vendor/echarts.min.js with its licence/notice. Do not install/download it per report, read its minified source into model context, or manually reproduce the library in a generated answer.

Author each chart container and one strict JSON option block, then one marker at the end of body. Use only JSON-serializable ECharts options; the supplied runtime implements callbacks for tooltip, resizing and applicable zoom. Give each chart a real title, period, units, source and nearby exact-value fallback.

```html
<div class="chart-block">
  <div id="trend" style="height:320px"></div>
</div>
<script type="application/json" data-report-chart="trend">
{"id":"trend","label":"Illustrative response history","unit":"ms","option":{"xAxis":{"type":"category","data":["Mon","Tue","Wed"]},"yAxis":{"type":"value","name":"ms"},"series":[{"name":"Service A","type":"line","data":[130,120,110],"connectNulls":false}]}}
</script>
<script data-report-charts></script>
```

The values above are illustrative, never real report data. Serialize JSON safely: escape literal less-than characters as `\u003c` before embedding, preserving names as data. Use null for missing points. Do not manufacture timestamps or histories.

Use a chart-block wrapper so the runtime's adjacent readout stays inside one Grid/Flex item. Inline height above is a simple fixed-height example; for responsive heights, use a CSS class without a conflicting inline height. The runtime respects nonzero CSS height, falls back to 320px only for visible unsized hosts, and defers hidden/zero-width hosts. It observes container dimensions when ResizeObserver is available, with window resize and native details-toggle updates as fallbacks. After custom tab/panel changes, call `window.ReportChartsResize()` when layout is available, especially in environments without ResizeObserver. See [layout boundaries](layout-boundaries.md). Existing apps should use their own chart lifecycle, including disposal.

## Strict JSON and conditional colour

JSON blocks cannot contain functions, arrow functions, comments, trailing commas, undefined, NaN, Infinity or JavaScript expressions. A quoted function is also not a working callback. Never use eval/Function to load configuration. Tooltip callbacks are already supplied by the runtime; other calculated choices must be resolved into data before serialization.

For red-up/green-down bars, compute each point's colour while preparing the data and serialize the result. This is a valid illustrative series (replace example values with actual data):

```json
{"name":"区间涨跌幅","type":"bar","data":[{"value":2.3,"itemStyle":{"color":"#B42336"}},{"value":-1.2,"itemStyle":{"color":"#21704D"}},{"value":0,"itemStyle":{"color":"#59636E"}}]}
```

Apply the same representation for signed flow values, using the report's units and colour convention. Standard string formatter templates are JSON-compatible where supported; function bodies are not. Use JSON.stringify on structured data when a builder is used, rather than splicing executable expressions into a JSON block.

Set data-report-chart to the same id as the JSON and container. This lets the runtime place a failure notice by the correct chart even if JSON parsing fails. Existing empty markers remain supported. One failed chart is reported through a visible notice and window.ReportChartErrors, while subsequent valid charts still initialize.

Run the existing packer once after writing HTML:

`node <skill>/scripts/inline-charts.mjs <report.html>`

The packer checks the report before writing and refuses invalid chart JSON, unresolved chart containers, duplicate chart configurations or malformed series shapes. It then inlines the local engine and shared runtime once, making the final file offline-capable without companion assets. The engine increases file size but does not require model-generated copies or network access. Do not create a custom bundler/build script to replace this command. The ordinary fixed HTML validator follows; screenshots are not part of the default report workflow. Passing these static contracts does not certify all ECharts semantics or actual rendering.

The packer embeds the chart engine, not unrelated images. Single-file output must already embed actual image bytes; see [image delivery](image-delivery.md). For an intended resource bundle or website, append `--delivery bundle` or `--delivery web` to both packer and validator commands. This does not fetch or bundle image files and does not make web dependencies offline-capable.

Use the project's existing equivalent chart engine for established apps instead. The observable interaction requirements remain the same.
