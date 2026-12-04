# Management-first P0 cashier checkpoint

Base: a3f7b5e. Scope and sequencing: 2026-12-04-management-first-release-plan.md and PRODUCT.md. No guardian/student/teacher portal redesign; no fixed UX budgets.

- Cashier read status separate from confirmed transaction feedback. Existing visible authorized records remain during refresh but stale collection/approval/session controls are locked; changed search clears selected invoice and amount. Failed reads clear prior data and offer explicit read retry.
- Receipt reads have their own pending/error state, abort superseded reads and do not replace a confirmed collection success with a misleading transaction failure. Explicit retry reads the receipt only; no duplicate collection. Existing exact minor-unit conversion, server approval and idempotency preserved.
- Fee demands uses shared read status and locks new submissions during refresh or uncertain mutation. Existing independent approval and scoped server contracts preserved.
- Mounted interaction suite 22/22 PASS (including two new cashier regression cases), existing cashier and fee-demand tests 3/3 PASS before final test-only additions; TypeScript, changed-file ESLint, production web build, route/PWA integrity, architecture PASS. Existing built-browser suite 3/3 PASS. Full P0 cashier/fee connected database, print, refund and browser visual acceptance remain open; no live evidence.
- Existing repository-wide auth lint defects and remaining management workstreams must be resolved before exact-candidate release. No merge/deploy or production changes.
