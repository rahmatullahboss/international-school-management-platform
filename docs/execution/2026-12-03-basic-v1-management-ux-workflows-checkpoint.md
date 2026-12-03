# Management UX workflow continuation — 2026-12-03
Supersedes remaining-work entries only where explicitly implemented; initial design and checkpoint remain authoritative. Shared local main still tracks origin/main behind 2 at start, with substantial pre-existing tracked/untracked changes; no git reset, stage, commit, merge or production deployment.

## Implemented
- Cash counter: capability-aware collection/receipt/refund/session views; retained mounted controls and shared status/retry/receipt panel. Focus amount on selected invoice, exact integer-minor full balance autofill (no automatic payment), refocus search when receipt is closed. Original single-invoice mutation and independent refund approval logic unchanged.
- Exam workspace: permission/state-aware routine, candidate/admit, question stages with selected-state text and preserved form DOM. Existing dirty navigation guard, version check, publishing and print rules unchanged.
- Student profile: read-only identity/guardian/contact/admission/birth/roll data from current authorized list, exact roster ID selection, existing edit action. Loaded and filtered counts visibly qualified; list SQL caps at 100, not a schoolwide count.
- Additional compact mobile/desktop tab and profile styles.

## Verification
- npm run typecheck PASS.
- Focused 13-file suite 48/48 PASS.
- Production web build PASS.
- Chromium management suite 2/2 PASS: six viewport layout fixture and built SPA intercepted synthetic reads; extended assertions for exact profile, exam stages, cashier amount focus/full balance autofill, view switching and preserved draft, zero page errors. No actual cash writes or real tenant credentials.
- Print suite result: see subsequent final receipt.
- Database migrations and domain mutation contracts unchanged.

## Remaining
- Real campus-scoped aggregate student/attendance/dues/approval KPI reads. Existing student/cash list SQL uses LIMIT 100 and fee invoice list LIMIT 200; never use their sizes as overall totals. Need permission-specific authoritative aggregate design, SQL and restricted-role acceptance if new backend is required.
- Unified student fee/attendance/results/history: current profile shows identity only. Add exact-ID scoped read APIs, never infer identity from name or phone.
- Full authenticated all-screen desktop/mobile acceptance, real save/retry and visual review. Synthetic browser evidence is not a production release gate.
