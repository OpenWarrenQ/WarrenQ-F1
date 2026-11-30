# Report navigation

Use the actual reading surface: a standalone document/iframe owns its viewport; a component follows its parent and scroll owner. A desktop side panel can be narrow, then expand to full screen. Reassess layout on size changes without reloads. Preserve the host/series design and keep application routes separate from report chapters.

## Choose by space and directory

- Short reports/articles can use ordinary anchors. Long data reports can use a side TOC when directory width, gap and readable body/data width fit together. Reading-led pages can place it outside the shared reading column, on the side matching their design. Never squeeze prose just to keep a sidebar.
- When space is constrained, use a compact top row if the actual links fit at a modest height; otherwise use a labelled directory disclosure with a current-chapter cue. Count, label length, hierarchy, text enlargement and available height all matter. Do not decide from screen width, device class or a universal node-count threshold alone.
- A tall side TOC needs a bounded, keyboard-accessible scrolling list. A compact directory must not occupy most of a short window: bound its list or use ordinary in-flow navigation. Keep full labels available inside the directory. Usually expose at most two heading levels; tabs represent alternative views, not sequential chapters.
- Keep one semantic link set and stable IDs across modes. Prefer changing layout over duplicating content/navigation or reloading the page. Preserve the reader's position as far as reflow permits; do not force-scroll to a heading on every resize. Keep native anchors, deep links and browser Back usable without JavaScript.

## Scrolling and offsets

- Scope navigation to its report and track the element that actually scrolls. Use window scroll for standalone documents; an internal overflow panel needs its own scroll event and coordinates. Do not assume the outer application's screen or toolbar belongs to an iframe's coordinate system.
- For long reports, make the top link bar or disclosure control sticky by default (`position: sticky` with an explicit `top` offset below real bars in the same scroll region). Keep it within a containing block spanning the report body, not a short title/header wrapper that ends before the chapters. Avoid incidental ancestor overflow that changes the sticky scroll owner; retain intentional host scrolling and table overflow. Give the bar an opaque readable surface and a local stacking level above body content but below host dialogs. Do not replace sticky with a viewport-fixed overlay as a routine fallback.
- Pin only the compact bar/control; bound and scroll an expanded directory. Recalculate offsets when the bar wraps or layout changes, using the sticky obstruction remaining after menu closure so headings and focused targets stay visible. Short-window, print and unsupported-feature fallbacks remain normal flow as described below.
- Set jump offsets from the actual sticky obstruction plus a small reading gap. Share this value with current-section tracking. Account for real host bars in the same scroll region; do not hardcode a copied 112px. A side TOC outside the body column does not add its height to body offsets.
- Reflect the latest section above the reading line using a throttled handler or an observer retaining full section state, with aria-current and a non-colour cue. Account for the document end and refresh after layout/anchor changes. Do not select solely from an observer's partial changed-entry list.
- Closing a compact menu must not leave focus in hidden links: after chapter selection, move focus to the destination without a second jump; Escape returns focus to the disclosure control. Avoid modal focus traps for an ordinary directory. Do not add animation requirements.

## Reuse and compatibility

Both [mixed data](../assets/mixed-data.html) and [interactive charts](../assets/interactive-charts.template.html) contain the same small inline navigation recipe: one native details/nav, container measurement, side/top/disclosure modes and measured offsets. Copy its CSS, markup and script together when needed; do not install a navigation library or build a separate script per report.

The example's data-content-min and data-toc-width are adjustable pixel budgets for that composition, not universal minimums. It offers a sidebar when there are more than three links and room for the chosen body width; otherwise actual link height determines top-row fit. Change these choices for the content. data-report-scroll marks an internal scrolling ancestor when adapting the example; --report-sticky-top is a pixel offset for a known bar in that scroll region. Its inline controller is scoped to each data-report-layout owner. Existing framework apps should use their own responsive/lifecycle mechanisms and clean up listeners/observers when unmounting.

ResizeObserver is an enhancement, not a dependency: without it, the example uses a compact directory in normal flow, still refreshing host offsets on window resize and menu use. Very short windows also use normal flow to preserve reading space. Without JS it leaves native links in normal flow. Unsupported sticky behavior falls back to normal flow; do not use whole-page overflow hiding to fake a fit. Container queries can follow an existing project's support policy but are not required. Avoid continuous polling and cross-frame access. Print removes the sticky UI and offsets while retaining content and source links.

During template maintenance, exercise wide/narrow containers, side-panel-to-full-screen changes, short windows, long/many labels, enlarged text, internal scrolling, no-JS/no-observer fallback, anchors and chart resize. Keep fixtures outside the skill. Ordinary report delivery retains the existing single structural check.

## Resolved footnotes

Build links only from the upstream on-disk numeric footnotes and their source rows. Never transform chat-only data-refId tags into local links. The entrypoint's provenance section takes precedence. Give repeated citations unique occurrence IDs while reusing the source target:

```html
<sup><a id="cite-1-a" href="#source-1" aria-label="来源 1">[1]</a></sup>
<!-- The matching source remains present, with its original text. -->
<p id="source-1">[1] Supplied source text. <a href="#cite-1-a">返回引用</a></p>
```

Use multiple return links when useful, without duplicate IDs. Keep the source appendix and legal text required by the pipeline; collapsing reference detail for reading does not permit removing it from the document. Prefer visible source targets for native fragment navigation; if references are in a disclosure, handle revealing the target and print expansion. Avoid overlays or sticky bars that hide targets. The mixed-data example demonstrates plain anchors without a dependency.
