# Management-first release plan — owner direction 2026-12-04

Authority: PRODUCT.md, DESIGN.md experience quality policy and ADR-008. Start from existing PR #222 / a3f7b5e050233694c4000c83cf01e70c5476f4c5. No duplicate implementation, no fixed UX asset-size or timing budgets.

## Scope and sequence

| Priority | Workstream | Acceptance required | State |
| --- | --- | --- | --- |
| P0 | Admin dashboard and shared management shell | Authoritative scoped KPIs, permission-aware drill-down, navigation continuity, keyboard/mobile | Synthetic Admin Settings/Fee browser flows PASS; authenticated/live sign-off open |
| P0 | Cashier and fee collection | Search, opening/closing, exact collection, receipt/reprint, due, refund independent approval, read failure and retry, duplicate-safe writes | Ephemeral PG18 and built-browser PASS; release blockers in 2026-12-04-management-first-admin-fees-browser-release-blockers.md |
| P0 | Admissions and student registration | Search, registration, corrections, profile, ID, print, lifecycle, isolation | Read refresh and stale-revision protection PASS; role/browser/print final review open |
| P0 | Fee demands and accounting | Fee item/schedule, draft generation/posting, opening due, cash collection, expense/salary, approvals, reconciliation | Local PG18 cash/fees/setup and scoped browser PASS; full release checks open |
| P1 | Staff and attendance | Staff create/link, staff/student attendance, corrections, reports | Existing partial evidence; final review open |
| P1 | Academics and exams | Academic setup, timetable, exam workflow, marks, publication, print | Existing partial evidence; final review open |
| P1 | Settings and permissions | Editable defaults, branding, roles, step-up, finance setup, permissions | Existing partial evidence; final review open |
| P1 | Management reporting and print/export | Scoped totals, drill-down, actual records, CSV/PDF/print where implemented | Existing partial evidence; final review open |

Defer separate Guardian, Student and Teacher portal redesign until Management acceptance and release. Keep their current functionality and shared security intact; teacher operations used by authorized management remain in scope. Do not add features solely to fill a checklist: distinguish existing, incomplete and missing capabilities. Escalate genuinely missing product decisions rather than inventing accounting policy.

## Definition of done

- Modern compact desktop and mobile operational UI, consistent hierarchy, readable Bengali/English, keyboard access, appropriate touch targets, focus, semantic forms/tables, distinct pending/empty/error states and recoverability. Use existing shared components and authorized routes.
- Preserve tenant/campus/identity boundaries, assurance, capability checks, exact minor-unit arithmetic, canonical ledger, independent approvals, revision conflicts, idempotency and audit. Never fabricate results or retry mutations automatically.
- Real built-browser tests for each management workflow, cold/warm navigation, repeated search, slow/failed reads, back/forward, mobile/desktop, keyboard and print; signed HTTP/database verification for affected business contracts. Synthetic fixture evidence is not live verification.
- Full exact-candidate regression, lint, typecheck, architecture, build integrity, dependency security/provenance, applicable database/migration/restore tests. Resolve known auth lint blockers without weakening security. Merge only reviewed candidate with mandatory gates green. Production deploy only authorized exact candidate and verify live authenticated role-scoped workflows; no test writes against real school records.
- Record exact SHA and test evidence for each slice. No claims of full completion on the basis of local build or partial browser coverage.

## First slice

Cashier and fee demands: separate read recovery from transaction outcomes, block stale-context writes during refresh/search, guard receipt request identity/order, preserve server-confirmed receipt and idempotency. Then extend built browser acceptance and complete remaining management modules.


## 2026-12-04 owner-approved adaptive UX follow-up (branch reconciliation)

Reviewed Main `c174957862ae53cdcdf949386c91aa6bde68d9e9`. Preserve the existing Basic V1 release and the established Management UX V2; this is a delta review, not a replacement project.

- The branches `integration/basic-v1-management-ux-20261203`, `integration/school-auth-ux-20261204`, `task/school-owner-access-ux-20261203`, `ux/smooth-operational-experience-v1`, and `ux/operational-school-erp-v1` are ancestors of reviewed Main (0 ahead).
- `task/school-ux-v2-continuity-20261203` has 4 unique commits and is 24 behind Main by ancestry. Every one of its seven compare-listed changed files has an identical Git blob SHA on reviewed Main and the task branch: basic-fee-demands.tsx, basic-pilot-interactions.test.tsx, production-basic-portal.tsx, production-operator-portal.tsx, management-layout.browser.tsx and the two management-first execution documents. Do not cherry-pick, reimplement or merge the obsolete branch merely because ancestry diverges. Preserve history.
- Existing evidence: permission-filtered searchable grouped navigation, sticky responsive shell, school branding/palette, scoped campus/finance summaries, setup checklist, student list/profile and responsive rows, weekly/daily timetable, cash transaction retry protection, attendance progress, print styles and Flutter adaptive rail/bottom navigation. Existing browser/test reports are historical isolated evidence, not fresh live certification.

### Delta backlog — verify each item on exact Main before editing

| Priority | Gap / target | Acceptance evidence |
| --- | --- | --- |
| P0 | Visual and task audit on desktop, mobile web and existing native staff/family apps | Built browser screenshots and actual synthetic role workflows at 320/360/390/430/768/1024/1366/1920 widths; no page-wide overflow; long Bengali names, zoom, keyboard, focus, contrast, empty/error/loading states. Record actual findings rather than invent a score. |
| P1 | Mobile web primary task navigation | Keep the current menu as More/all tasks; expose Home and at most three role-relevant existing authorized shortcuts; never invent routes, bypass capability filters, cover content or interfere with print or keyboard. Native Flutter already has adaptive navigation; reuse it. |
| P1 | Dashboard hierarchy and next actions | Keep authoritative existing campus/finance summaries and setup checklist; reduce repeated link groups only where discoverability is retained. Pending actions must be real scoped data, show unknown/unavailable accurately, and deep-link to authorized filtered views. |
| P1 | Student list and admission | Verify real API search coverage, pagination or bounded results, class/section filters and return-to-list state. Reuse existing profile and duplicate/idempotency handling; safe editable defaults only, no automatic record merge. |
| P1 | Attendance and cashier | Reuse existing unmarked counters, explicit submit, receipt recovery and duplicate-safe transactions. Improve sticky actions on small screens if needed; keep selected student/invoice and actual amount visible; preserve explicit confirmation, independent approvals, correction and stale-write guards. |
| P2 | Exams, timetable, staff, accounts, reporting, settings | Verify existing implementations first; optimize keyboard marks entry, responsive filters, consistent labels and summaries, grouped setup and print/export. Do not add parallel records, APIs or accounting rules. |
| P2 | Navigation continuity and performance | Reuse existing client-side route navigation, scoped cache, lazy loading and intent prefetch. Measure representative cold/warm and low-bandwidth journeys. LCP/INP/CLS are diagnostic benchmarks, not arbitrary new release gates; use Core Web Vitals guidance and actual device/field evidence when available. |
| Later | Separate guardian/student/teacher portal redesign | Follow existing management-first sequencing; preserve their current functionality and security. Native mobile verification is distinct from responsive web tests. |

Design: keep settings-driven palette and Bengali typography, compact desktop sidebar/topbar, progressive disclosure, one obvious primary action, text-labelled status, touch-friendly controls and permission-aware search. No decorative dashboard overhaul or unnecessary dependencies. Prefer existing shared primitives and canonical business contracts. Never auto-submit financial/attendance/marks mutations, infer a student's attendance, show fabricated numbers, or retry uncertain writes with a new key. Preserve school/campus/role/cache isolation and print behavior.

Reference guidance: [NN/g usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Core Web Vitals](https://web.dev/articles/vitals), [Material adaptive design](https://m3.material.io/foundations/layout/applying-layout/window-size-classes). The existing PRODUCT.md/DESIGN.md and reviewed ADRs remain authoritative.

Execution: start from current remote Main in an isolated clean worktree; do not reset or stage the shared dirty workspace. Reconcile existing open PRs first. Implement only confirmed gaps in small reviewed changes, retain exact-SHA test receipts, and use existing release requirements and current owner-approved policies (including any explicitly documented risk waivers). Do not interpret a waiver as a successful backup/restore. No new OIDC or external SSO requirement. This follow-up is not proof of live deployment or release acceptance.

### Adaptive mobile navigation implementation checkpoint

Base: `37d7ee4ce7ba3b1486a8aa463ac76c668d5f3de9`. The existing management shell has a searchable mobile menu, but no persistent mobile task shortcuts. Implement a mobile-only in-flow sticky task bar using Home, up to three existing role-local authorized destinations, and More (the existing full menu). Desktop and print remain unchanged. Native Flutter navigation is not replaced. Added targeted unit and mounted-interaction tests for permission-filtered shortcuts and More toggling. Isolated candidate integrated Main `362f7c540e7c4f2442b47e9dd3239c4e448396c8`: mounted interactions 32/32 PASS, TypeScript and production web build PASS, focused ESLint PASS, management Chromium 4/4 PASS (320/360/390/430/768/1024/1366/1920 viewport reflow; mobile-only visibility, 44px minimum shortcut height, unauthorized shortcut absence, print hiding), print Chromium 7/7 PASS. Synthetic fixtures only. Full Vitest regression at `8187a563c8a16cdabf8c47537e4f0ac43acf4468`: 1628 passed, 1 skipped (legacy external Neon test), zero failures. Repository-wide ESLint PASS. Extended built Chromium management suite 4/4 PASS after adding More keyboard Enter/Escape focus restoration and direct attendance shortcut navigation with existing session/document continuity. Reviewed synthetic dashboard screenshots at 390×844 and 1366×900; task bar visible only on mobile, Bengali labels readable, no apparent clipping in captured views. Existing scoped KPIs, pending approval counts and setup checklist already exist; optimize presentation only, not duplicate APIs. Physical mobile keyboard/device and live authenticated verification remain open. Do not claim deployment or full release acceptance from this evidence.

### Compact operational dashboard checkpoint

Base: Main `98f5ffc72519560e7df8d8da61221fc7f875c29c` (PR #244 merged). No active dashboard-specific PR or matching remote branch was found before implementation. Reuse the existing role-local shortcut selector (up to three); remove those shortcuts from the repeated dashboard task groups without removing any authorized destination. Separate existing API-provided approval counts into a compact review queue, with positive counts before zero counts; omit unavailable fields and never invent links or additional totals. No API, permission, schema, financial or authentication changes.

Evidence: mounted UI 34/34 PASS, including role-scoped shortcut deduplication and absent-field / absent-route / positive-before-zero cases. Built Chromium management suite 4/4 PASS including eight viewport widths, queue ordering and unique task links. Visually reviewed synthetic 390×844 and 1366×900 dashboards. Production web build PASS after limiting Tokio/Rayon worker threads (unrestricted build timed out due to OS thread exhaustion). Full regression and live verification remain separate. No real school data used or production deployment performed.

### Student list usability checkpoint

Base: Main `21cac71a567a2148cd69e1e22e24505f3d30ded6`. Existing office registration, correction, CSV, profile/history and server-side conflict handling remain canonical. Reviewed the existing API and `202612020001_BASIC-01_office_registration.sql`: its list action searches student identifier or name and returns at most 100 campus-scoped rows. Section filtering is client-side over those rows; do not represent this as a complete school-wide list or total. Implement 25-row client pagination, explicit loaded/matched/displayed range, clear search/filter, and profile opener focus restoration. Preserve the CSV export of all loaded filtered rows, rather than only the visible page. No changes to registration or correction payloads, tenant scope, or database migrations.

Evidence: targeted UI 37/37 PASS (52-row paging across three pages, zero extra reads for local page changes, filter/reset, focus restoration, existing registration/correction behavior). Chromium management 4/4, TypeScript, web build and focused ESLint PASS. Full Vitest attempt failed due OS process-thread exhaustion/EPIPE; bounded single-worker attempt timed out; local CI quick passed format, lint, architecture, secret boundary, incident policy, projection policy, activation contract and typecheck before unit-coverage timed out. These are infrastructure limits, not a successful full-suite result. Server-side pagination, search by guardian phone/roll, and full-campus section filtering require a separately reviewed forward-only database/API change; not completed by this slice. Old admissions/student portal branches have divergent histories and are not merged as part of this scoped change. Production deployment and live acceptance remain separate.

### BASIC-25 — full-campus student paging/search checkpoint (2026-12-05)

Base: Main `1c03e7511e3579763a6fce964605463d4e39ff36`. Add forward-only `202612050001_BASIC-25_office_student_pagination.sql` as migration order 35 in `infra/database/basic-v1-migration-manifest.json` (after AUTH-18). It adds a single security-definer, campus/permission-scoped **read-only** function; preserves BASIC-01 registration, edit and old GET behavior. The new GET path requires validated page=1..10000; page size is fixed at 25. Search is literal and covers name, student number, guardian name/phone and exact roll; class-section filter is server-side and tenant/campus-authorized. Response contains actual total, page, pageSize and hasMore. Mutation payloads, idempotency, receipts and canonical data are unchanged.

Deployment dependency: apply BASIC-25 in the existing Basic V1 migration order and verify production-runtime credential readiness **before** deploying the API/Web code using `page` requests. The credential-ready function's existing owner/direct-table/direct-sequence/forbidden-function/role restrictions remain intact; its approved executable SECURITY DEFINER count changes from 51 to 52 for the added read function. Do not silently skip or weaken this check. The old GET without `page` retains the earlier bounded contract. Rollback of the API/Web candidate does not require deleting the additive SQL function.

Frontend: authorized search and section filters now request server pages; 25 visible students, exact total, previous/next; CSV explicitly exports only the loaded page, not an unbounded full-school database dump. Clear search and profile focus restoration retained. No client-side claim of complete data without the server pagination metadata.

Evidence: isolated PostgreSQL 18.6 office fixture with 105 additional synthetic students PASS (beyond legacy 100, deterministic pages, guardian phone/roll, cross-campus/permission denial, malformed/oversized pages). Full isolated Basic V1 setup with `SCHOOL_NATIVE_AUTH=1` PASS including AUTH-14..18 postflight and post-BASIC25 production credential/privilege-drift readiness. Targeted API/UI tests 46/46 PASS, management Chromium 4/4, print 7/7, TypeScript/Web build/ESLint PASS; whole Vitest 1633 PASS, 1 preexisting external Neon test skipped. No authenticated Production deployment or actual school data changes.

Next: retain owner-approved Management-first scope; admission form guidance, consistent attendance/cashier UX, marks entry, staff and settings/reports responsive review, followed by exact deployed runtime evidence. A clean Main merge does not constitute live production acceptance.
