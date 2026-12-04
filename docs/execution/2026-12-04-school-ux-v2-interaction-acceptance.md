# School UX V2 — interaction acceptance

Base: 77506bd. Apply the owner-approved experience quality policy in DESIGN.md; no numeric asset or timing gates.

## Research and implemented behavior

- W3C disclosure navigation pattern: preserve native navigation links, mobile disclosure Escape closes and restores trigger focus; https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/.
- WCAG 2.2 focus visibility: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum. Sticky header clearance, fixed skip link, bounded scrollable mobile navigation and keyboard focus affordances. Not a full WCAG conformance audit.
- Existing permitted menu supports Bengali names/group labels and case-insensitive English route terms; result status, empty state, single-match Enter activation with composition guard. No new grants or routes. Campus prefetch respects offline and browser Save-Data. Same-path navigation clears an existing fragment instead of silently retaining it.

## Actual built Chromium fixture

- Desktop/mobile overflow and navigation visibility at six widths; public/login fail-closed.
- Mobile menu focus, no-match result, Escape and trigger focus, uppercase English search, single-result Enter, authorized student profile and fee/result tabs.
- Admin attendance and exam navigation, browser back/forward, Finance dashboard/cashier round trip without extra document or workspace bootstrap requests.
- Deliberately held attendance read: header and menu remain available, destination gets focus, previous student table is removed, final attendance interaction succeeds after release. No real school data or writes.

Checks: repository TypeScript PASS; scoped ESLint PASS; production web build PASS; built browser suite 3/3 PASS; experience build integrity PASS; architecture/reachability PASS.

Remaining: repository-wide auth lint defects previously identified; complete per-module visual and accessibility acceptance, exact-SHA full regression and authenticated live release verification. No production deploy or merge in this checkpoint. No claim of live performance or complete WCAG conformance.
