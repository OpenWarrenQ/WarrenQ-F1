# Quality gates

Apply the relevant checks once, with the repair budget in SKILL.md.

- Title and main task/conclusion are evident; evidence is nearby.
- Within the same pass, check text roles, paired tag colours on their actual surfaces and container ownership. Compact comparisons and focused detail serve different tasks; do not substitute repeated cards and tiny text for hierarchy. Instructions to the author are not reader-facing subtitles.
- Preserve facts, units, periods and sources. Derived tags have a stated basis.
- Complete standalone HTML has an explicit skeleton, title, unique IDs and valid local anchors. Components/fragments follow the owning project's structure and checks, without artificial document wrappers. Inspect parser warnings without automatically rebuilding.
- In the existing review pass, check that same-column report prose has no accidental narrower cap; distinguish intentional reading columns, callouts and wide figures. Check parent constraints, long tokens and local table overflow. Follow [layout boundaries](layout-boundaries.md); neither the presence of ch nor unequal widths alone is an error. Static validation does not measure computed layout.
- The same fixed check parses every chart JSON block and verifies its id/container and typed series structure. Functions and other JavaScript-only values must not appear in JSON. Conditional colours are explicit per-point data, not callbacks. Static success is not proof of full ECharts runtime compatibility.
- Ordinary reports use the fixed static check without screenshots or browser/CDP startup. Browser verification is for an explicit request, an observed defect, or reusable-component development; state which coverage actually ran.
- Chapter links reach visible headings; long reports show current location. Navigation fits the owning container and directory, with reachable compact access when space is limited. Sticky offsets follow actual obstruction and tracking follows the scroll owner. Short reports can use simple anchors. Exercise resize/full-screen transitions during reusable-template maintenance, not as a new browser loop for every report.
- Resolved footnotes reach the corresponding retained source rows. Dates, units, event stages and gaps survive visualization; flag upstream conflicts instead of silently correcting them. No mandatory chart-count, font-size-count or paragraph-width-ratio scores.
- In the existing single pass, compare supplied datasets with rendered graphics: each distinct usable time series has a trend view or a concrete exception. Entity tables with history include mini trends for all eligible rendered rows; CSS classes or empty chart containers do not count.
- Main temporal sections have readable full charts when dates, magnitudes or benchmarks matter. Comparison/composition/matrix sections use suitable bars, stacked graphics or heatmaps when supported. Text explanations and one token chart do not replace dataset coverage. Keep exact values accessible.
- Tags help scan entities, status columns and decision items; consistent vocabulary and nearby evidence. Repeat layouts for comparable entities.
- Controls work with keyboard/touch and only require reachable states. Essential content survives optional JS/motion failure.
- Charts show units, period, provenance and text fallback; no broken images or blank essential charts.
- Single-file HTML embeds actual image bytes and required CSS/JS. The same fixed validator rejects literal external image/CSS dependencies by default, including local paths, responsive candidates and backgrounds. Use explicit bundle/web delivery only for that intended output; include bundle assets and state online requirements. Static resource checks do not prove image decoding, nested SVG/JS-generated dependencies or recipient access; see [image delivery](image-delivery.md). No extra routine browser pass.
- Full browser charts include working value inspection and applicable legend/zoom controls through the bundled runtime or equivalent. Inline SVG mini trends are allowed. Static full-chart exceptions must be explicit; do not infer interaction from a visible line alone.
- Print checks apply when print delivery matters; interaction checks match actual control complexity.

Record observed checks, not scores. Static checks do not certify visual layout, facts or behaviour. Checker failure does not justify a chain of replacement checkers.
