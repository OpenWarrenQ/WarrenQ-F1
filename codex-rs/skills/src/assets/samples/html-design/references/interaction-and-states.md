# Interaction and states

Read when building forms, menus, dialogs, async controls or other stateful UI. Implement states that the actual workflow can reach; do not manufacture a state gallery.

## Core contract

- Every interactive control has a visible default and keyboard-focus state.
- Pointer affordances also work with keyboard and touch. Put hover-only styling inside `@media (hover: hover)`.
- Keep border width, padding and element dimensions stable between states.
- Use `:focus-visible` with a 2–3px ring that contrasts with both the control and its surrounding surface.
- Touch targets are at least 44×44 CSS px where practical.
- Disabled controls explain why when the reason is not obvious. Use native `disabled` where appropriate; otherwise pair `aria-disabled` with blocked activation.
- Loading, error, empty and success states are required only when the underlying workflow can produce them.
- State is never communicated by colour alone.

## Forms

- Use persistent visible labels; placeholders show format or examples, not field identity.
- Validate on blur, then revalidate touched fields on change.
- Associate helper/error text with `aria-describedby` and set `aria-invalid="true"` on errors.
- Reserve stable space for helper/error text to avoid layout shift.
- Keep inputs editable during remote validation when possible; disable the submission action while in flight.
- Error copy states what failed and how to fix it.

## Menus, popovers and dialogs

- Prefer native `<dialog>` for modal content and the Popover API for lightweight menus where browser support matches the project.
- Support Escape, explicit close, focus return and light-dismiss when appropriate.
- Keep overlays out of clipping containers and reposition them near viewport edges.
- Use `aria-expanded`, `aria-controls` and relevant menu/listbox semantics only when their behavioural contract is implemented.
- Background content must not remain keyboard-reachable while a modal is active.

## Async and destructive actions

- Show skeletons for predictable content shapes and inline progress for local actions.
- Preserve the action label or an accessible equivalent while loading.
- Use optimistic updates only when rollback is reliable.
- Prefer Undo for reversible actions. Confirm irreversible or high-impact actions.
- Announce material async updates through an appropriately scoped `aria-live="polite"` region.

## Control specifics

- Textareas resize vertically unless the product has a concrete constraint.
- Native selects, checkboxes and radios are preferred unless custom controls reproduce keyboard and assistive-technology behaviour.
- A visual switch remains a checkbox semantically.
- Comboboxes support arrow navigation, Enter selection, Escape close and stable input focus.
- Tooltips are hoverable, dismissible and persistent enough to read; focus-triggered tooltips appear without pointer delay.

Verify the real changed workflow with keyboard and touch-sized layout. Do not infer working behaviour from CSS classes or screenshots.
