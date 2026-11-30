# Motion

Read only when motion helps explain hierarchy, state or causality. Stillness is a valid default, especially for reports, reading-led pages and print-oriented output.

## Language

- Use one coordinated motion language rather than unrelated effects.
- Prefer `transform` and `opacity`; avoid animating width, height, position, margin or padding.
- Entering elements decelerate; exiting elements accelerate and finish sooner.
- Keep continuous movement rare and away from reading or decision areas.
- Do not hide essential content until JavaScript or animation runs.

```css
:root {
  --dur-micro: 120ms;
  --dur-short: 220ms;
  --dur-long: 420ms;
  --ease-out: cubic-bezier(.16, 1, .3, 1);
  --ease-in: cubic-bezier(.7, 0, .84, 0);
  --ease-in-out: cubic-bezier(.65, 0, .35, 1);
}
```

## Patterns

- **State changes:** 100–220ms; focus and errors remain instant.
- **Menus and tooltips:** 150–250ms, with a shorter exit.
- **Dialogs and drawers:** opacity plus a small transform over 250–350ms.
- **Disclosure:** prefer a grid-row technique or instant state over measuring and animating arbitrary heights.
- **One-shot reveal:** use only for a meaningful group or first-view hierarchy; cap the total stagger around 500ms.
- **Scroll-triggered effects:** use `IntersectionObserver`, fire once and avoid applying them to every section.

## Reduced motion

Under `prefers-reduced-motion: reduce`, remove spatial travel and continuous decorative movement. Show final content immediately or use a short opacity change. Functional progress indicators may remain, but must not flash or spin aggressively.

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
```

Avoid parallax, custom cursors, perpetual card motion, layout-property animation and multiple simultaneous ambient loops. For event-level feedback, read [microinteractions](microinteractions.md).
