# School Management — Management UX V2 engineering completion and production readiness
Date: 2026-12-05 (Asia/Dhaka). Scope: **Management-first Basic V1 responsive web UX**, not the full School ERP or a general-production approval.

## Canonical source and merged implementation
Reviewed GitHub Main: `e0b74d736b7a0f89c644f130c1e03df5d6cf243b`.

| Workstream | Merged PR | Result |
| --- | --- | --- |
| Existing-branch reconciliation and UX delta roadmap | `#244` preceding docs | Existing work reused; no duplicative old branch merge |
| Permission-scoped adaptive mobile navigation | [#244](https://github.com/rahmatullahboss/international-school-management-platform/pull/244) | Main; native Flutter untouched |
| Compact dashboard and actual approvals queue | [#247](https://github.com/rahmatullahboss/international-school-management-platform/pull/247) | Main; current scoped KPIs reused |
| Student list 25-row UX, reset and focus recovery | [#249](https://github.com/rahmatullahboss/international-school-management-platform/pull/249) | Main |
| Full-campus server-side student pagination, section/name/ID/guardian phone/exact roll | [#253](https://github.com/rahmatullahboss/international-school-management-platform/pull/253) | Main; additive BASIC-25 DB migration is NOT live |
| Progressive authorized admission form and advisory duplicate warning | [#254](https://github.com/rahmatullahboss/international-school-management-platform/pull/254) | Main |
| Responsive Attendance cards, explicit Save/Submit, Cashier invoice and due context | [#256](https://github.com/rahmatullahboss/international-school-management-platform/pull/256) | Main |
| Mobile Marks cards, incomplete/invalid scores and Staff edit focus | [#257](https://github.com/rahmatullahboss/international-school-management-platform/pull/257) | Main |

Existing Settings setup checklist, grouped settings, report CSV/print, timetable desktop week/mobile day, staff access, existing Guardian/Teacher/Student native adaptive navigation, independent correction and scoped APIs remain canonical. No parallel finance, student or marks records were created. Remaining **general UX polish/performance and real-user workflow measurement** are not falsely marked complete.

## Current source-level verification
- Main candidate UI targeted tests, TypeScript, lint, architecture boundary, artifact validation and release build: PASS in dedicated clean worktrees.
- At exact pre-merge Marks/Staff candidate: Vitest **1665 passed, zero failed, one legacy external Neon test skipped**; built management Chromium **4/4**; print Chromium **7/7**. Merged Main includes those changes and the documented branch.
- Clean merged Main `e0b74d7`: `npm run build` PASS (API and Web).
- Production Worker **API and Web Wrangler deploy --dry-run** PASS. This is only packaging/binding verification: neither Worker was deployed.
- Local CI Quick on clean Main: format, lint, architecture, secret boundary, incident retention, projection policy, activation contract, typecheck PASS. Remaining unit-coverage stage **timed out at external execution 180s limit**, so the quick profile is **NOT FULL PASS**. Do not substitute the earlier full Vitest result for a completed coverage receipt.

## Actual live, read-only Production observations — December 5, 2026
Source of truth: linked School Supabase project; no writes or migrations issued.
- PostgreSQL **17.12**, **105** `platform.schema_migration` receipts; **24** BASIC-01..24 receipts; **AUTH-14 through AUTH-18 0/5**; **BASIC-25 0/1**; `platform.basic_office_students_page` absent.
- Exactly **1** `platform.tenant` row exists; this count does **not** establish an authorized isolated owner pilot tenant.
- Executed canonical `infra/database/verification/school-auth14-18-production-preflight.sql` read-only: **20/20 checks PASS**, status **`SCHEMA_PREFLIGHT_PASS_RELEASE_NOT_AUTHORIZED`**, `production_authorized=false`. No postflight or data migration run.
- Supabase Security Advisor: **3 INFO** RLS-enabled device tables with no policy (may be deliberately deny-all); **39 WARN** functions with mutable search_path (triage invocation and privilege of each, avoid speculative bulk edits); **1 WARN** public `citext` extension. These are findings, **not adjudicated vulnerabilities or evidence of exploitation**. Current remediation references: [RLS/no policy](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy), [function search_path](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable), [extension in public](https://supabase.com/docs/guides/database/database-linter?lint=0014_extension_in_public).
- Cloudflare production Worker deployments were last observed at **2026-12-03T17:39:38Z (Web)** and **2026-12-03T17:16:49Z (API)**. These dates precede the UX V2 merge.
- Read-only Cloudflare Access API returned **0 Access applications** for the associated account. Other possible access restrictions have **not** been independently verified. Public landing `/` returned HTTP **200**; anonymous `/auth/v1/workspace` returned **401**. The 401 proves one anonymous API denial, **not** owner-only isolation or all negative role tests.

## Release contract and remaining actual dependencies
Follow the existing [controlled owner pilot contract](2026-12-04-school-owner-led-pilot-admission-v1.md), not an invented certification program. Existing owner decisions are settled: native email/password + signed JWT, no OIDC; owner conducts business UAT after controlled pilot; no mandated manual backup/PITR and known irreversible-loss waiver (but never call a waiver a restore PASS). The committed `config/production/owner-pilot-admission.template.json` remains **pilotAuthorized=false**, **productionAuthorized=false**, and has no isolated tenant or external evidence references.

**Deployment remains BLOCKED** until the real checks are established:
1. Candidate integrity/security: exact SHA evidence, live credential and session/revocation/AAL2/tenant-negative access checks, and triage of relevant advisor warnings. Local fixture tests are not live role/tenant acceptance.
2. Tenant and audience isolation: verify a real authorized pilot tenant and actual owner-only Access/edge policy (Cloudflare Access currently has no apps) and server-side authorization. Do not expose unverified modules to unrelated schools.
3. Live migration preflight + authorized release operator: use current read-only AUTH preflight; apply AUTH-14..18 **once in documented sequence** only when the pilot admission and migration dependencies are truly met; require exact receipt/postflight and credential evidence. Apply additive BASIC-25 migration in manifest order **before** shipping an API/Web pair that sends `page` requests; verify its function/ACL/Production credential readiness.

Only then deploy exact, pinned API, Web and Cron; verify real deployed version IDs, anonymous and cross-tenant denial, health, alerts, incident control, and owner desktop/mobile post-deploy UAT. **No further owner policy vote or ceremonial approval gate is requested**; these are existing technical safety dependencies. Do not silently merge owner-only pilot with a public general release.

## Handoff tracker
| State | Item |
| --- | --- |
| DONE | Main UX code merge for Navigation, Dashboard, Students, Admission, Attendance, Cashier, Marks, Staff |
| DONE | Local fixture unit/browser/print, native PostgreSQL 18 integration for BASIC-25; clean Main build and both Cloudflare Worker dry-runs |
| DONE | Live read-only AUTH schema preflight 20/20 |
| INCOMPLETE | Local CI Quick coverage stage timed out |
| PENDING TRIAGE | Security advisor warnings; live signed-role negative and permission tests |
| BLOCKED | Owner-only pilot boundary: no observed Cloudflare Access app and no equivalent verified restriction |
| BLOCKED | Live AUTH-14..18 (0/5), BASIC-25 (0/1); no production SQL changes made |
| PENDING | Actual live deployment and owner real UAT; real browser performance measurements (LCP, INP, CLS) |
| PRESERVED | Other unmerged worktrees and unrelated Main engineering efforts |

Status statement (previous checkpoint): **Management UX V2 source implementation is merged and locally verified; Production is not migrated/deployed and overall release is not complete.**

## 2026-12-05 Management-first Settings/Reports UX continuation

Source baseline for this isolated UX worktree: `0f3a8ba3a1ee366b0e28e4968958e99a14f707aa`. The other agent owns all Production deployment, database migration, audience isolation and rollout decisions. **This continuation does not change any of those.**

- School Settings: task-oriented quick links, visible only for existing `canSetup` / `canRoles` permissions, open the existing `details` group and focus its native `summary`; no new settings API or write.
- Responsive settings: existing teacher assignments, section mapping and permission tables retain semantic desktop tables while 320–390px viewports show readable labeled cards. The mobile quick links are compact two-column 44px touch targets, with no horizontal overflow.
- Permission management: search existing allowed permission descriptions/keys, optionally show only permissions already enabled for the selected role, display count/empty results; selecting a new role clears filters. Existing per-permission confirmation, role editability and canonical mutation are untouched.
- Finance Settings: mount the existing `BasicFinanceSetup` only after its collapsible section is opened for the first time. Do not unmount it when closed after first use, so a possible pending idempotent write is not lost. Avoid unneeded initial sensitive read.
- Reports: existing safe CSV codec, formula-injection protection and exact visible-row export remain unchanged. Show the number of *displayed* rows to avoid confusing a paginated view with a whole-campus export; explain empty CSV unavailability.

### Verification (source-only)
- Targeted mounted UI **42/42 PASS** including navigation/focus, lazy finance read, permission search/only-enabled filter, absence of unintended writes; CSV **3/3 PASS**. Combined **45/45 PASS**.
- Chromium built management / staff denial / public landing **4/4 PASS**. 320px and 390px Settings quick links, overview cards, role permission filter/columns inspected in synthetic browser screenshots. Accessibility: native summary focus and 44px interactive targets.
- Print Chromium **7/7 PASS**, TypeScript, ESLint, Prettier, production-target *web build only*, architecture and execution artifact checks PASS.
- Full repository Vitest **NOT a PASS receipt on this candidate**: default single-worker fork run encountered host `EPIPE` after multiple tests; follow-up threads pool hit host OS thread limit (`Resource temporarily unavailable`). No test assertion failure was established from these infrastructure interruptions. Existing previous exact-SHA full-suite receipts remain historical only.
- No Production database mutations, Cloudflare Worker deploy, live account UAT, migration or contract activation. The other deployment agent must validate its own pinned Main SHA and actual runtime; do not use this UX-only receipt as Production certification.

### 2026-12-05 continued operational UX: Staff Attendance and Student Lifecycle

UI source baseline: Main `8548619517c39fc9da956060feb7aa3dbc9b5b31` after PR #261. No deployment, migration, Worker, permission or API contract changes.

**Staff Attendance** reuses the same role-scoped GET, idempotent Save/Correction and monthly report APIs. Mobile width 320–390px now shows daily editable employee rows and monthly counts as labeled cards without sideways scrolling. Daily / Monthly / Refresh have a compact 44px-button group; the correction checkbox/label remain together. A live marked/remaining count and unsaved-change indication clarify what is not persisted. The Save button stays in the document when disabled and becomes a sticky action above mobile navigation only when enabled. Attendance states remain explicitly chosen; no automatic marking, approval or write was introduced. Monthly CSV exports the existing server-scoped report and unchanged columns.

**Student Lifecycle** reuses its existing authorized search, separate edit form, canonical submit, confirmation and idempotency. Mobile student rows use the existing card CSS rather than a duplicate component, with labels and Bengali active status. The form focuses when opened, exposes current class/roll and preserved prior due before a move, promotion or withdrawal, and Cancel restores focus to the same triggering row action. On successful response without a verified `dueMinor` string, the UI prompts a balance recheck rather than fabricating zero previous due. Server response and canonical accounting stay authoritative.

**Evidence:** targeted UI tests 44/44 PASS including Staff Attendance implicit-write guard, current/mobile fields, lifecycle keyboard-focus restoration and missing-due proof. Built Chromium management / public / least-privilege tests 4/4 PASS with 390px screenshots of daily/monthly staff attendance and student lifecycle plus explicit 320px no-overflow guard. Print Chromium 7/7 PASS; TypeScript, targeted ESLint/Prettier, Web production build, architecture boundaries and artifact validation PASS. Full repository Vitest on the exact final UX source candidate **1678 PASS / 0 FAIL**, with 1 pre-existing skipped external Neon test (299 files passed, 1 skipped). This is engineering QA only. Production deployment and migration remain the responsibility of the separate release agent.


