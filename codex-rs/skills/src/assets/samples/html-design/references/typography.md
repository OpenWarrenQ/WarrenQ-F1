# Typography by role

Read when selecting or adapting text styles. SKILL.md contains the minimum default scale and default-styles.md its implementation values. Do not load a font catalog, request theme approval or add font-scoring checks.

## Family and language

- Preserve the brand, report series or owning application's family and sizing conventions. The entrypoint's local fallback stack is a simplified-Chinese starting point, not a universal font mandate. Use appropriate Traditional Chinese, Japanese, Korean, Latin or RTL families for other primary languages; preserve lang and direction where relevant.
- Font lists are fallbacks, not guaranteed identical rendering on every device. A local fallback should remain readable offline. Use supplied project fonts when available; no remote font download, full CJK font bundle or automatic installation by default.
- For dense reports, a coherent sans-serif family works for headings and body. Reading-led pages may use a supplied/local serif for headings or quotations when it suits the subject; maintain a reliable fallback. Do not force a serif editorial style on tables or applications.
- Charts default to the owning container's computed font family; explicit chart settings win. Canvas labels do not automatically inherit CSS. If an existing app loads fonts asynchronously, use its chart/font lifecycle instead of adding another generic loader.

## Hierarchy and rhythm

- Use a small named set of roles from the entrypoint rather than numerous near-identical sizes. On platforms with only a few real weights, establish hierarchy through size, spacing and placement as well as weight. Avoid making all names, values and sentences bold; preserve semantic emphasis.
- Section gaps should separate topics more strongly than paragraph gaps within a topic. A subheading belongs closer to the following evidence than to the preceding paragraph. Use the existing spacing scale; the report example starts with 32-40px section separation and 12-16px internal gaps.
- Divide genuinely different claims into subheadings/paragraphs or a suitable comparison. Keep primary reasons readable; muted small text is for source, scope and supporting metadata, not a place to hide uncertainty.
- Chinese body tracking defaults to zero. Do not add letter spacing, condensed text, synthetic slant or global justification to manufacture a polished appearance. Preserve brand/language-specific treatments when intentional.
- Respect the user's font size and zoom. Use rem where it fits the project, unitless line-height and wrapping, and reduce columns before shrinking meaningful content. Long titles may wrap; do not silently truncate substantive headings.

## Numbers and labels

- Align comparable numeric columns consistently, usually right; pair signs, precision and units. Use tabular numerals when supported by the font. This does not make dates, amounts or whole paragraphs require a monospace font.
- Units may be visually secondary but remain legible and attached to the relevant value. Preserve meaningful ranges, currency, period and basis. Code/identifier typography is appropriate for code or literal identifiers, not every company name or percentage.
- Tags express supplied classifications. Keep their vocabulary, foreground/background pairs and text role consistent. Avoid several synonym tags for the same fact or turning whole explanations into pills.

Typography is reviewed within the normal composition pass. Pixel-size counts or font-family names alone do not certify quality; do not introduce another automatic audit loop.
