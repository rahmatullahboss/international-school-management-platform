# Management Basic V1 — exact Main isolated signed HTTP E2E and release continuation

**Date:** 2026-12-07. **Reviewed Main SHA:** `30b371da2ab14824f20b28cf35c1d8b1e6e5525e`. **Status:** isolated QA only; `productionAdmission=NOT_VERIFIED`. See [read-only Production audit](2026-12-07-management-ui-production-release-audit.md).

## Reproduced QA

Run from an isolated, clean development worktree using the already-present `postgres:18` Docker image:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_BASIC_V1_HTTP=1 SCHOOL_S04_CANDIDATE=1 SCHOOL_S05_CANDIDATE=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

**Exit 0**. The harness started a disposable PostgreSQL 18 with `--network none`, no published port, no durable data volume, private socket and automatic cleanup; confirmed zero residual `school-v1-pg18-*` containers after completion.

- Canonical setup, registration, tuition/cash counter, attendance, cards, exams, HR, fiscal period and Management read checks passed in the isolated fixture.
- Native AUTH-09 through AUTH-18 setup passed, including exact AUTH-14–18 **isolated postflight PASS**. This is **not** an authorized live migration receipt.
- BASIC-25 pagination, BASIC-26 monthly finance and BASIC-27 grade/subject signed scope, CAS, replay, immutable assignment history and forged exam/timetable write denial passed.
- BASIC-28 grading policy isolation, revision/CAS, duplicate/replay and non-mutation of historical results passed.
- Actual Worker/auth/RPC over signed isolated HTTP and real PostgreSQL: **2/2 Chromium tests PASS**. Denied Teacher, Guardian and Student Management reads; one synthetic student completed Registration → Finance → Attendance → Exam.
- Runtime identity/grant-drift readback PASS. No production database, application accounts, API or Web Workers were changed.

## Same-source broad verification

| Gate | Result |
| --- | --- |
| Repository `npm exec --offline -- vitest run --maxWorkers=2` | **1,768 PASS, 0 FAIL**, 1 pre-existing external Neon skip; 315 passing files |
| `npm run typecheck` | PASS |
| `npm run check:boundaries` | PASS; 71 reachable Web runtime files |
| Production Web build | PASS |
| Chromium print | **7/7 PASS** |
| Chromium management | Final complete rerun **7/7 PASS**, but two earlier complete runs had transient wait/load timeouts. **Intermittency remains under observation; do not claim repeat-stable 7/7.** |
| Targeted browser test for detailed Settings | PASS independently; the specific Settings content wait is raised from 5s to 10s without removing content assertion |
| Browser test source ESLint | PASS |

A signed isolated fixture, green local regression, an anonymous HTTP 401 and a Wrangler packaging check **do not establish live authenticated business acceptance**. No exact-source physical device run or owner-only Cloudflare Access readback occurred in this QA stream.

## Release and roadmap decision

**Production UI promotion remains HOLD** pending actual production owner-only audience boundary proof (Cloudflare Access or an independently verified equivalent), a valid external pilot admission record and owner risk-waiver evidence, exact live AUTH/BASIC receipts, real Admin/Cashier/Admissions and least-privilege Staff login/MFA and cross-tenant denial, then deployed version, monitoring and rollback proof. Do not fabricate an Access app, bypass the approval contract or expose a version URL; do not reapply already recorded migrations.

This release is specifically the Management UI work. The broader universal School/Madrasa roadmap still has S01 and S02 in progress, S05 partial, and S06–S12 not started according to the tracked checkpoint; additional implementation is a separate substantial workstream, not certified by this E2E run.
