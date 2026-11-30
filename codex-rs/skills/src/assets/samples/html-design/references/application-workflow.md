# Applications and components

Read the existing implementation first. Preserve framework, routes, ownership, tokens and controls. Build the actual workflow as the initial screen.

Components inherit the host container and design system. Scope copied example styles and DOM queries to their owner; standalone templates' global selectors are not drop-in application styles. Use project checks for components/framework source, not the complete-document validator. Read [layout boundaries](layout-boundaries.md) for embedded panels and responsive data regions. Stateful apps retain their chart lifecycle and disposal conventions rather than importing the standalone report runtime unchanged.

Prioritize frequent tasks, dense readable data, stable controls and predictable navigation. Use [data display](data-display.md) for dashboards when useful. Filters/drawers need a real task, not just catalog availability.

Implement reachable states: remote data may need loading/empty/error, filters need selection, links need focus/hover, forms need validation. No eight-state preview for every component. Keep component changes within their owner and actual integration. Read [interaction and states](interaction-and-states.md) for complex controls and [microinteractions](microinteractions.md) only when feedback needs implementation detail.

Reuse the existing icon library and design system across pages and iterations. Preserve mobile access to important fields/actions. Verify the changed workflow and desktop/mobile layout with the shared protocol.
