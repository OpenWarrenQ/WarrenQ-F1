# Layout boundaries

Read when choosing width ownership, mixing reading/data sections, embedding components or fixing a sizing defect. These rules apply across languages and industries; they are not a mandatory page layout or an extra delivery checklist.

## Choose the owning container

- Standalone data reports: optionally cap the overall content width on large screens. Within the same column, normal prose uses available width; do not default to a global `p { max-width: 65ch }` or equivalent narrow cap in another unit.
- Reading-led articles/sections: control measure on a shared reading container, with ordinary prose and figures following it. Choose for language, font and actual space, not a fixed character quota. `ch` measures the zero glyph, not a Han character; it remains useful in appropriate Latin-reading contexts. Long content alone does not request a narrow layout.
- Mixed pages: reading sections, wide data sections, split comparisons, captions and callouts can coexist intentionally. Keep exceptions local; do not force every paragraph, card or chart to the same width.
- Applications/components: inherit the host's layout, breakpoints and CSS conventions. Scope imported styles and queries; do not apply a document-wide reset to repair a component. A narrow host panel can exist inside a wide viewport. Use the project's supported responsive mechanism; do not require container queries or a new framework for this repair.

Alignment concerns containers at the same hierarchy, accounting for padding. It does not mean matching a chart's inner plot rectangle, stretching mini charts/controls, filling a short sentence, or forcing justified text. Preserve intentional reference/brand composition.

## Responsive and overflow boundaries

- Follow parent space, not `100vw` for normal report content. Desktop width suggestions are maximums, not minimums. Account for navigation/sidebar space; collapse columns or change chapter access before content becomes cramped. Report side panels may occupy less than half of a desktop window and later expand to full screen: respond to the current container and directory size, including low-height windows. An iframe owns its viewport; a component inside a wider page follows its parent. Preserve useful reading order when columns stack; see [report navigation](report-navigation.md).
- Ordinary block paragraphs usually need no width declaration. Removing an accidental max-width is preferable to universal `width:100% !important`. `max-width:100%` alone cannot undo a narrow ancestor, fixed width, grid track or flex constraint. Inspect actual cascade, ancestors and padding when debugging.
- Respect the box model. In the affected grid/flex region, use shrinkable tracks/items where needed (for example `minmax(0,1fr)` and `min-width:0`), without globally removing minimum sizes from controls or miniature graphics.
- Let prose/URLs wrap where appropriate; preserve meaningful number/unit groups. Wide tables and preformatted code may scroll locally with accessible labels/focus. Do not hide whole-page horizontal overflow to conceal a defect or globally use `word-break:break-all`/`white-space:nowrap`.
- Consider text enlargement, long translated labels and mixed scripts. Allow navigation/tag groups to wrap or use an appropriate compact navigation pattern. Preserve directionality and use the host's logical-spacing conventions for RTL layouts.

## Charts and delivery modes

- Keep a chart, its readout and caption in one owning wrapper, especially inside Grid/Flex. Set responsive chart height in CSS. The bundled standalone runtime respects measured CSS height, supplies a fallback only for unsized visible hosts, and waits for nonzero width before initialization.
- Reuse its container observer. For application-controlled visibility/layout changes, especially without ResizeObserver, call `window.ReportChartsResize()` after layout is available, or use the existing app chart lifecycle. Framework mounts/unmounts must manage their own observers/listeners/disposal; the report runtime is for a standalone document, not a general component manager.
- A report requires usable text/data fallback when chart scripts are unavailable. JS-restricted previews, print and email are distinct delivery environments; use an explicit compatible alternative rather than promising interactive canvas everywhere.
- When print is requested, check paper width, tables, open data details, navigation and chart sizing. Do not assume removing overflow makes a wide table fit. A print-specific table layout or static equivalent may be needed; do not add this work to ordinary browser-only delivery.

## Verification scope

Repair known selectors/containers, not every occurrence of a unit. A static checker cannot determine actual line width, CSS cascade, chart dimensions or visual intent; do not add a blanket ch ban or a paragraph/chart width-ratio gate. During template/runtime maintenance, exercise wide/narrow and embedded-like containers, a mixed reading section, long tokens, CSS-sized charts and hidden-to-visible charts. Check print when changed or requested. Keep these regression fixtures outside the runtime skill package and do not impose browser/screenshot loops on each generated report.
