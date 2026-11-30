# Ambient backgrounds and expressive hover

Read when the brief calls for atmosphere, depth or expressive interaction. These effects are optional enhancement, not a default requirement. Reports and dense tools normally use plain surfaces unless a subtle layer materially supports hierarchy.

Use at most one ambient background language and one or two hover languages per page. Decoration never carries information, intercepts input or reduces text contrast.

## Ambient choices

### Grid or dots

Suitable for restrained technical contexts. Keep opacity low and fade the pattern before it competes with tables or long text.

```css
body::before {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  opacity: .16;
  background: radial-gradient(var(--line) 1px, transparent 1px);
  background-size: 24px 24px;
  mask-image: linear-gradient(#000, transparent 72%);
}
```

### Top spotlight

A single radial gradient near the top can establish depth without tinting every section. Use a fallback colour before any `color-mix()` value.

### Paper grain

A very low-opacity inline SVG noise layer can reduce a synthetic flat appearance on editorial surfaces. Keep it decorative and test text contrast over the final composite.

### Expressive modes

Aurora meshes, contour lines, scanning lines, particles and animated borders require a matching subject or explicit direction. Limit them to a focal region; do not combine several families.

## Hover languages

- **Underline growth:** useful for text links and navigation.
- **Small displacement:** 1–2px for primary actions; return to rest on active press.
- **Bottom indicator:** a stable option for selectable rows or cards.
- **Pointer spotlight:** appropriate only for low-density visual cards; update CSS variables and avoid expensive per-frame shadows.
- **Tilt, magnetic movement or animated border:** reserve for a small number of prominent brand elements and provide a static touch/focus treatment.

Place pointer-only effects inside `@media (hover: hover) and (pointer: fine)`. Information and affordance must remain complete without hover.

## Safety and performance

- Ambient layers use `pointer-events: none`.
- Prefer CSS and composited properties; avoid permanent JavaScript animation loops.
- Keep concurrently moving decorative elements to a minimum.
- Provide a static fallback for unsupported gradients, masks and filters.
- Disable ambient and spatial motion under `prefers-reduced-motion: reduce`.
- Recheck contrast whenever an effect changes the rendered surface.
- Avoid heavy effects in print, data-dense regions and low-power/mobile contexts.

For timing and reduced-motion behaviour, read [motion](motion.md). For feedback tied to user actions, read [microinteractions](microinteractions.md).
