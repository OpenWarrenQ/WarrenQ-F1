# Microinteractions

Read when feedback, transitions or direct manipulation materially clarify a user action. A microinteraction has a trigger, state change, feedback and end condition. If the feedback communicates nothing, omit it.

## Defaults

- Keyboard first, hover second. Every hover affordance has a focus or touch equivalent.
- Keep focus and error signals instant.
- Animate `transform` and `opacity` by default; avoid layout-property animation.
- Use no more than a few repeated interaction patterns on one page.
- Respect `prefers-reduced-motion`; preserve the state change without spatial motion.
- Successful actions whose result is already visible do not need celebratory toasts.

## Timing

| Duration | Use |
| --- | --- |
| 80–120ms | Press feedback, toggle response |
| 150–200ms | Hover, tooltip and simple fades |
| 250–300ms | Menu, dialog and content swap |
| 400–500ms | Complex entrance or rollback |
| 0ms | Focus, keyboard selection and errors |

Exits are normally shorter than entrances. Reuse:

```css
:root {
  --ease-out: cubic-bezier(.16, 1, .3, 1);
  --ease-in: cubic-bezier(.7, 0, .84, 0);
  --ease-in-out: cubic-bezier(.65, 0, .35, 1);
}
```

## Useful patterns

- **Button press:** translate by 1px or scale to 0.98 for about 100ms; keep the focus ring visible.
- **Copy:** replace the button label with “Copied” and a check, then restore it. No separate toast.
- **Tabs:** move the selection indicator; crossfade content without sliding the reading direction.
- **Accordion:** animate disclosure only when useful; do not animate to/from `height:auto`.
- **Tooltip:** delay incidental pointer hover, but show immediately on keyboard focus.
- **Async update:** apply an optimistic state only when failure can restore the previous value and present a retry or Undo.
- **Number update:** announce only the final value, not every animation frame.
- **Drag/reorder:** expose a visible drop target and provide a keyboard reorder path.
- **Page entrance:** at most one restrained, one-shot sequence. Body text should not repeatedly reveal during reading.

## Avoid

- `transition: all`
- universal card lift/scale
- animated focus rings
- bounce or elastic easing for ordinary controls
- auto-rotating content without controls
- cursor followers, parallax and hover-only functionality
- toasts for visible success
- confirmation dialogs for easily reversible actions
- infinite decorative loops competing with content

For coordinated page-level timing, read [motion](motion.md). For control semantics and async states, read [interaction and states](interaction-and-states.md).
