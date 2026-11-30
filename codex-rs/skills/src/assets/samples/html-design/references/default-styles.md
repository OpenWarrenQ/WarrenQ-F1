# Default styles

Use only when no explicit direction, brand system or recurring-series design already applies. Defaults select a starting visual language, not mandatory sections. Finance and non-finance reports share the same base.

## Report base

Inline these tokens in standalone HTML; reuse existing names in an application. No separate CSS export is required.

```css
:root {
  --page-bg: #F5F7FA;
  --surface: #FFFFFF;
  --surface-muted: #EEF2F6;
  --text: #20272C;
  --text-muted: #59636E;
  --border: #DCE1E5;
  --primary: #245EC7;
  --secondary: #0F766E;
  --focus: #245EC7;
  --header-bg: #17324D;
  --header-text: #FFFFFF;
  --header-muted: #DCE7F2;
  --header-link: #DCE7F2;
  --header-edge: #4E8DC1;
  --tag-neutral-text: #43505C;
  --tag-neutral-bg: #E8EDF2;
  --tag-info-text: #245EC7;
  --tag-info-bg: #EAF0FC;
  --tag-positive-text: #21704D;
  --tag-positive-bg: #E2F1E8;
  --tag-warning-text: #875B13;
  --tag-warning-bg: #FFF0D3;
  --tag-risk-text: #A33445;
  --tag-risk-bg: #F8E4E7;
  --market-up: #B42336;
  --market-down: #21704D;
  --font-body: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif;
  --font-number: var(--font-body);
  --radius: 6px;
}
```

- Use a navy title/date band as the focal point of a standalone data report, with a light grey canvas and white data surfaces below. Body sections use spacing/rules; one existing executive summary may use #F2F6FC with dark text. Keep most of the body neutral. Header colour is ordinary layout styling, not an optional ambient effect.
- Blue marks links, current chapter, focus and the principal data series. Teal distinguishes a supporting comparison. Neutral categories stay grey; warning/risk/positive roles use the paired tokens.
- Use the entrypoint's default roles: report title 30px (24-28px in narrow space), section 22px, subheading/entity 18px, body 16px/1.75, table 14px/1.5, supporting text 13px/1.6 and key values 30-36px. Prefer rem equivalents in the host's scale (at a 16px root: 1.875rem, 1.375rem, 1.125rem, 1rem, .875rem, .8125rem). Respect user font settings; do not force an html pixel font size. Letter spacing is zero; comparable numeric columns use tabular-nums, matching precision and units. These are starting points, not checker thresholds; see [typography](typography.md).
- A content max-width around 1180px is a desktop starting point where data density warrants it; shrink within the available parent space. Same-column report paragraphs do not get their own narrower width cap. Reading-led sections control width on a shared container. Tables can scroll locally on mobile; see [layout boundaries](layout-boundaries.md).
- Tags use paired foreground/background values, normally the supporting-text role and 4px radius. Give labels room to wrap at the group level. Keep 1-3 meaningful tags per entity by default. Each surface variant owns both colours: for a dark header, for example, use text #EDF2F7 on tag background #253847; do not only override the text while retaining the light tag background. Scope variants explicitly (e.g. .tag--inverse), and recheck final composited colours if opacity is added.
- Use subtle row hover and visible focus; surfaces do not require continuous motion, glass blur, gradients or glow.

## Type-specific overrides

Keep the base's semantic tag and focus tokens. Override only the selected page type; do not output every variant or add a theme switch by default.

| Type | Overrides | Layout / typography |
| --- | --- | --- |
| Dashboard / tool | page-bg #F3F5F7; primary #0F766E; secondary #245EC7 | Compact toolbar and rows; page heading 22-26px; body 14-15px; task navigation persists |
| Marketing / brand | page-bg #FFFFFF; surface #F3F6F5; primary #0F766E; secondary #245EC7 | Subject-led imagery and unframed sections; brand/category headline 40-56px desktop, 30-36px mobile when length permits; body 16-18px |
| Reading-led editorial | page-bg #FAFAFA; text #29272D; primary #873B59; secondary #245EC7; pale header variant below | Shared reading container sized for the language and available space; deliberate wide figures allowed; headline 32-40px desktop, 26-30px mobile; body 16-18px; system CJK fonts remain the default |

Choose by reading task: a financial essay can be editorial, while an inventory report uses the data-report base. A prototype inherits the closest functional type. Repeated outputs retain the selected palette.

## Header treatment

Use a class on the report's own header, not a global header rule that changes host navigation. Include title/date/scope and an optional short lead; long summaries stay in the body. This example sits inside the owning content column, without negative margins, viewport widths or fixed height. An edge-to-edge band inside a padded card requires that card's actual padding contract; do not copy negative margins from an unrelated layout. A standalone report inside an iframe still uses its available column; a fragment inherits its host. Brand/series design and explicit plain/white output override these defaults.

```css
.report-header {
  box-sizing: border-box;
  min-width: 0;
  padding: 28px 32px;
  border-radius: 6px;
  border-bottom: 3px solid var(--header-edge);
  background: var(--header-bg);
  color: var(--header-text);
  overflow-wrap: break-word;
}
.report-header h1 { color: var(--header-text); }
.report-header .muted, .report-header small { color: var(--header-muted); }
.report-header a { color: var(--header-link); text-decoration: underline; }
.report-header a:focus { outline: 2px solid var(--header-link); outline-offset: 3px; }
.report-header .tag--inverse { color: #EDF2F7; background: #253847; }
.report-header--soft {
  --header-bg: #EAF1FA;
  --header-text: #163651;
  --header-muted: #425E79;
  --header-link: #245EC7;
  --header-edge: #245EC7;
}
@media (max-width: 680px) {
  .report-header { padding: 20px 16px; }
}
@media print {
  .report-header, .report-header--soft {
    --header-bg: #FFFFFF;
    --header-text: #20272C;
    --header-muted: #43505C;
    --header-link: #245EC7;
    --header-edge: #DCE1E5;
  }
  .report-header .tag--inverse { color: #43505C; background: #E8EDF2; }
}
```

Use `class="report-header"` for data reports, adding `report-header--soft` for reading-led reports/editorial. Put these scoped rules after generic text/link rules; pair colours for any additional controls. Keep source links attached to the same evidence. Default to a solid fill: gradients, images, motion and external fonts are not required. The two working HTML examples include the navy treatment; no new runtime or per-report browser check is needed.

## Charts and semantic colour

For non-directional categories, start with blue #245EC7, teal #0F766E, ochre #875B13 and berry #873B59. Preserve category-to-colour mapping across charts, and distinguish series through labels, markers or line styles as well. Avoid a different colour for every metric.

Financial rise/fall uses the established report convention. For Chinese-facing reports with no specified convention, use market-up red and market-down green with signs and a legend. A rising price is not automatically a positive assessment. Risk/positive tags describe assessed outcomes and require their own evidence.

Body/chart colour pairings are intended for the supplied light surfaces; header pairings belong to their specified header surface. Recheck contrast if foregrounds/backgrounds are changed or blended with imagery; do not apply light-body tokens unchanged to a dark theme.
