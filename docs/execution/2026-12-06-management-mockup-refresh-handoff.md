# Management mockup refresh — engineering handoff

Date: 2026-12-06 (Asia/Dhaka). Reviewed application source: `ac7d4b27c1eccac401f5311cf4c221a07e0fea74` (Main). Scope: Admin and Office Staff/Cashier management web UX, not general production authorization.

## Delivered source

| PR | Scope |
| --- | --- |
| [#265](https://github.com/rahmatullahboss/international-school-management-platform/pull/265) | Shared management shell, palette, responsive cards and controls, attendance and finance visualizations, student/staff/cashier/exam/timetable refinements |
| [#269](https://github.com/rahmatullahboss/international-school-management-platform/pull/269) | Scoped operator register search, refresh, stale-record removal and denial regression |
| [#274](https://github.com/rahmatullahboss/international-school-management-platform/pull/274) | Complete authorized report shortcuts, including report destinations also available as priority actions |

Existing admissions stage filtering, monthly finance chart, school settings and reusable authorized workspaces are preserved. No new role grants, parallel student/finance records, or UI-specific migration are introduced by the report shortcut change.

## Local evidence

| Check | Result and source |
| --- | --- |
| Mounted management interaction tests | 45/45 PASS on report candidate `76003afaf0cc3b9a504fea61b2064e70b6e34982` |
| Web production build and TypeScript | PASS on same candidate |
| Management Chromium | 5/5 individually observed PASS on merged application source `ac7d4b2`; four passed in full run, one screenshot timeout passed on focused rerun |
| Print Chromium | 7/7 PASS on `ac7d4b2` |
| Architecture boundaries and web reachability | PASS on `ac7d4b2` (64 reachable runtime source files) |
| Targeted ESLint | PASS, zero warnings on changed management source and tests on `ac7d4b2` |

Print tests include private-photo identity cards, A4 admit/routine, branded A5 receipt and multipage attendance, without navigation controls. Browser evidence uses isolated synthetic data. No exact-current full repository test-suite receipt, physical-device measurement, pixel-for-pixel mockup comparison or live authenticated acceptance is claimed.

## Deployment handoff

The designated deployment agent owns database migration, runtime deployment and live acceptance. Follow the existing [Management activation contract](59-basic-v1-management-production-activation-contract-v2.md) and [previous readiness evidence](2026-12-05-management-ux-v2-release-evidence.md). Do not deploy from the old dirty local checkout.

- Pin the latest reviewed application SHA; verify the existing production release IDs and actual migration receipts. The December 5 observations in the previous evidence file are historical, not a new live readback.
- Reconcile AUTH-14 through AUTH-18, BASIC-25 student pagination and BASIC-26 monthly finance in canonical manifest order. Check applicable native-auth and runtime credential readiness and exact receipts; do not apply already-recorded migrations a second time.
- Establish the authorized pilot audience, verify server-side tenant and role denial, and package the exact compatible API/Web candidate. Record real deployed versions and rollback limitations.
- Verify native login and authorized Admin, Admissions, Cashier and Staff workflows in desktop/mobile browsers; include reports/print, actual monthly data and pagination, forbidden operations and no stale records after denied reads. Use authorized test data only.
- Record live receipts and owner acceptance separately. Do not treat fixture tests as live acceptance.

Status at the initial `ac7d4b2` checkpoint: scoped UI implementation merged and locally verified. Production deployment, current live migration/credential evidence, full exact-candidate release verification and live user acceptance remained outstanding. No production writes, migrations or deploys were performed by this UX stream.

## Follow-up regression — Main `e3629601c9575796e8130e954fc6152ec2bd2f76`

Date: 2026-12-06 (Asia/Dhaka). This check includes subsequent S04 grade-subject assignments (BASIC-27) and S05 institution grading-policy (BASIC-28) source merged by separate agents, **in addition to** the Management UX work described above.

| QA gate | Exact-source local result |
| --- | --- |
| Full Vitest suite (`npm exec --offline -- vitest run --maxWorkers=2`) | **1,753/1,753 PASS**, 313 files PASS; 1 existing external Neon test skipped |
| Repository TypeScript (`npm run typecheck`) | PASS |
| Web build (`npm run build --workspace=@school/platform-web`) | PASS |
| Management Chromium synthetic browser | **5/5 PASS in one complete run** |
| Print Chromium | **7/7 PASS in one complete run** |
| Architecture and runtime reachability | PASS, 70 reachable runtime source files |
| Production API Wrangler packaging (`--env production --dry-run`) | PASS |
| Production Web Wrangler packaging (`--env production --dry-run`) | PASS |
| Selected UI source Prettier | PASS |

No assertion failures occurred in the full Vitest, browser, or print suite on the pinned application source. A Production `wrangler --dry-run` proves packaging only, **not deployment or live operation**. No source code or application DB changes were made by this QA stream.

Separate S04/S05 release tracker records their own production database and Worker deployment receipts; those are **release-agent records**, not fresh live readback or authenticated UAT by this QA stream. Consult [universal institution tracker](2026-12-06-universal-institution-tracker.md) and current release agent readback before acting; do not replay BASIC-26, BASIC-27 or BASIC-28 migrations that already have matching production receipts. Owner-role/cross-school real-session security tests and final live workflow acceptance remain distinct from these local fixture results.
