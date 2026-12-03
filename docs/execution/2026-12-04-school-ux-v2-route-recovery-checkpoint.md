# School UX V2 — route recovery and bundle checkpoint

Base: caf4c5f533d303b784b4e5b0a355847b816f2c3c.

- Move student-specific history and read hook to the student module, preserving scoped data checks and authoritative server reads. Share the existing money formatter; no change to amount semantics.
- Route-keyed task error boundary isolates render or lazy-import failures from the authorized navigation shell. Offers explicit reload and dashboard navigation. Does not retry transactions automatically or expose exception detail.
- TypeScript, changed-file ESLint, production web build, architecture/reachability PASS. Focused Vitest 24/24 PASS; Chromium management/public 3/3 PASS.
- Student history is loaded only for relevant tasks. Fixed UX targets are retired; actual browser and authenticated live experience must be evaluated under `DESIGN.md`.
- Existing repository-wide 58 auth lint errors remain; type-order experiment reverted. No security guard bypass, no auth policy changes. Full module-specific acceptance, Main merge, deployment and authenticated live verification remain open.
