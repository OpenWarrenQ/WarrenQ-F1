# Legacy colour protocol — dual declaration for Chromium ≤ 110

**This file is the legacy fork's single source of truth for how colour is written to CSS. It overrides every "OKLCH only" / "Use OKLCH for every colour" instruction elsewhere in this skill** (including `color.md`, `custom-theme.md`, `export-formats.md`, theme files under `references/themes/`, and component archetype files). The *palette design* rules in `color.md` (paper bands, tinted neutrals, one accent, chroma caps, contrast floors) are unchanged — this file only changes the *serialization* of the resulting values.

## Why this exists

OKLCH, OKLab, LCH, Lab, `color-mix()`, relative colour syntax (`rgb(from ...)`), and `color(display-p3 ...)` are supported only from **Chromium 111 / Safari 16.4 / Firefox 113**. On older engines — notably embedded WebViews pinned to Chromium 108–110 — every declaration using them is **dropped as invalid**, colours cascade to inherited/black-on-white defaults, and the page renders effectively monochrome while the layout survives.

The fix is not to abandon OKLCH (perceptual uniformity is still the right design tool, and modern engines deserve the wide-gamut values). The fix is **dual declaration**: ship a computed hex/rgb equivalent for the old engine, and the OKLCH value for the new one. Both engines render the same palette to the eye; nothing about the design degrades.

## The custom-property trap (why naive fallbacks fail)

For normal declarations, successive-declaration fallback works:

```css
a { color: #0059E9; color: oklch(52% 0.21 264); }  /* old engine keeps the hex, drops the oklch line */
```

For **custom properties it does NOT work**. Custom properties are not value-validated at parse time — `--x: oklch(...)` is *accepted* on Chromium 108, silently overrides the hex line, and only fails later at computed-value time when `var(--x)` is used, at which point the whole `color:` declaration becomes invalid and falls back to inherited/black. Since html-design's locked-token discipline routes **every** colour through `:root` custom properties, the naive pattern would reproduce exactly the black-and-white failure this fork exists to prevent.

**Therefore: colour tokens MUST use the `@supports` upgrade pattern below. Successive-declaration fallback is permitted only on plain (non-custom-property) declarations.**

## The canonical token block (mandatory pattern)

Every colour token is declared twice — fallback first, OKLCH upgrade second:

```css
:root {
  /* legacy fallbacks — hex / rgb() only, consumed by Chromium ≤ 110 */
  --color-paper: #FBFAF8;
  --color-paper-2: #F5F3EF;
  --color-ink: #23262E;
  --color-accent: #0059E9;
  --color-focus: #0059E9;
  /* …all other colour tokens… */
}

@supports (color: oklch(50% 0.1 250)) {
  :root {
    /* OKLCH upgrades — consumed by Chromium ≥ 111 / Safari ≥ 16.4 / Firefox ≥ 113 */
    --color-paper: oklch(98.5% 0.004 80);
    --color-paper-2: oklch(96% 0.006 80);
    --color-ink: oklch(22% 0.012 80);
    --color-accent: oklch(52% 0.21 264);
    --color-focus: oklch(52% 0.21 264);
    /* …same token names, same order… */
  }
}
```

Rules:

1. **Fallback block comes first, upgrade block second.** The `@supports` condition itself is old-engine safe (`@supports` has shipped since Chromium 28; an unknown value simply evaluates to false).
2. **Same names, same count, same order** in both blocks. A token present in only one block is a bug (gate 48a).
3. **Fallback values: hex (`#rrggbb` / `#rrggbbaa`) or `rgb()/rgba()` only.** No `hwb()`, no named colours, no `hsl()` (allowed in principle, but hex/rgb keeps one canonical fallback form — pick hex for opaques, `rgba()` for alphas).
4. **Non-colour tokens (fonts, spacing, easings, radii) are unaffected** — declare once, outside any `@supports`.

## Alpha / tint tokens

OKLCH-with-alpha (`oklch(52% 0.21 264 / 0.12)`) falls back to a computed `rgba()`:

```css
:root {
  --color-accent-veil: rgba(0, 89, 233, 0.12);
}
@supports (color: oklch(50% 0.1 250)) {
  :root {
    --color-accent-veil: oklch(52% 0.21 264 / 0.12);
  }
}
```

Do **not** approximate an alpha tint by pre-blending against the paper colour unless the tint is only ever used on that one surface — pre-blended hexes break on any other background.

## Converting OKLCH → hex/rgb (the design step)

The fallback must be the **same colour**, not an eyeballed neighbour. Procedure:

1. Design the palette in OKLCH exactly as `color.md` / `custom-theme.md` prescribe.
2. Convert each value with a reliable converter (oklch.com, culori, colour-science, or browser devtools on a modern engine) and record the sRGB hex.
3. If a value is **out of sRGB gamut** (very high chroma, typical of vivid accents), the converter will clamp — verify the clamped hex still reads as the intended hue; if the clamp is visible and unacceptable, lower chroma by 0.01–0.02 *in the OKLCH design* and re-convert, rather than shipping two perceptually different colours.
4. Record both values in the token block, fallback first.

The stamp and preview block continue to quote the OKLCH values (they are the design source of truth); the hex fallbacks live in the token block itself.

## Banned on legacy targets (hard rules)

These constructs are invalid on Chromium ≤ 110 and must not appear in the artifact **outside** an `@supports` upgrade block:

- `oklch()` / `oklab()` / `lch()` / `lab()` — upgrade-block only.
- `color-mix()` — no safe fallback pattern inside custom properties; pre-compute the mixed value as a hex/rgba token instead (define both states as explicit tokens, e.g. `--color-accent-hover`).
- Relative colour syntax (`rgb(from var(--x) r g b / 0.5)`, `hsl(from ...)`) — same treatment: pre-compute.
- `color(display-p3 ...)` / `color(rec2020 ...)` — upgrade-block only, and only as an optional third tier above OKLCH, never as the sole declaration.

Hover / active / disabled colour variants therefore must be **explicit tokens** (`--color-accent-hover`, `--color-accent-active`), each dual-declared — do not derive them with `color-mix()` at render time.

## Gradients

Gradient stops reference tokens like everything else (`linear-gradient(90deg, var(--color-accent-deep), var(--color-accent))`), so the token block covers them. If a gradient must be written inline, the successive-declaration pattern applies to the whole `background` shorthand:

```css
.banner {
  background: linear-gradient(90deg, #08409C, #0059E9);
  background: linear-gradient(90deg, oklch(38% 0.13 262), oklch(52% 0.21 264));
}
```

Keep the banned-pair list from `color.md` (no purple→cyan etc.) — the protocol changes serialization, not taste.

## Interaction with the rest of the skill

- **`color.md`** — palette *design* rules unchanged; its "OKLCH only" principle is superseded by this file's dual-declaration mandate.
- **`custom-theme.md` § B** — palettes are still *constructed* in OKLCH; § B.8 (added in this fork) requires emitting each value with its fallback.
- **`export-formats.md`** — `tokens.css` must be written in the canonical two-block form above; DTCG/Tailwind/shadcn exports keep OKLCH values but must note that `tokens.css` is the legacy-safe artifact.
- **Theme files (`references/themes/*.md`) and component archetypes** — their OKLCH snippets are *design references*; at emit time every value passes through this protocol.
- **Slop-test gate 48a** — a colour token missing its fallback (or an upgrade block missing its token) fails the build.

## Pre-ship self-check (legacy engine)

Before handoff, verify on the actual legacy target (or devtools with CSS overrides disabled):

1. Page renders with full colour — no black-and-white fallback, no transparent surfaces.
2. Accent, focus ring, table headers, chart fills all show the theme hue.
3. Modern engine spot-check: same page shows identical perceived colours (the OKLCH tier is active).

If step 1 fails, the cause is almost always a bare successive-declaration pair on a custom property, or a token declared in only one of the two blocks. Fix the token block, not the symptom.
