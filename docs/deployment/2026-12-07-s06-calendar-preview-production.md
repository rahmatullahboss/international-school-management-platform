# School Management — S06 Calendar draft preview Web-only production release

**Date:** 2026-12-07 (Asia/Dhaka). **Product:** `school.ozzyl.com`. **Scope:** Static Web Worker only.

## Exact source and CI admission

- Merged Main: `2f3f07e9e45054fafc2936189dd395ca5dd56e66` (PR #296 and earlier PR #295).
- Test candidate: `588bc1eaa3719aec49714e8ac2d39e4c59487106`; Git tree **identical** to Main: `725c901920486f1b64e6a2af4dc18705b319ab31`.
- Complete Local CI: **35/35 PASS**, `LOCAL_PASS`, `dirtyBefore=false`, `dirtyAfter=false`, `sameHead=true`, frozen install.
- Receipt: `.tmp/local-ci/588bc1eaa371-LE4g67/receipt.json`; SHA256 `3241ec74cfb2c31b56f8bc7bbb7b5a23743ff0118b3fa53f2bcd3196ed1b582e`.
- Covers full unit coverage, PG18 isolated signed HTTP + double cold restore, six PG18 gates, all three Platform Chromium shards, Management/Print browser, security/lint/build/architecture, API/Web dry-run, dependency audit, licensing and provenance.
- Focused S06 35/35 PASS, whole Vitest 1,797 PASS / 0 FAIL / 1 historical external Neon skipped, Management 7/7 and Print 7/7 PASS before final receipt.

## Cloudflare Production readback

- Web Worker: `international-school-platform-web-production` custom domain `school.ozzyl.com`.
- Version **`16fadafa-a002-4756-b230-e1f98fe70004` at 100% traffic**, deployment created `2026-12-07T04:55:53.074Z` (10:55:53 Bangladesh time).
- Previous Web: `be1a6e56-b0c5-4153-b5d9-461da2725a8c`. Retained in Cloudflare deployment history as a rollback target; no rollback was exercised.
- Deployed exact Web build: 63 total static assets, 35 new/modified uploaded; entry `/assets/index-DMrVnUz1.js`, S06 Wizard bundle `/assets/school-setup-wizard-FjWzPIxu.js`, both returned live HTTP 200.
- Private `PLATFORM_API` service binding retained; `APP_ENV=production` retained. API Worker `77a4d5d3-cf23-443f-be9c-d5c42a4769f5` unchanged. **No Production database migration, API release, user-data write or configuration grant.**
- Command executed from clean exact-tree Web source:
  `npx --no-install wrangler deploy --env production --keep-vars --strict --message 'S06 weekend holiday and per-term preview from Main 2f3f07e; exact-tree 35/35 LOCAL_PASS'`

## Independent live read-only postflight

- Live landing HTTP 200; Native Auth readiness 200/ready; projection-worker readiness 200/ready, zero missing configuration.
- Anonymous Workspace and Finance register responses HTTP 401, not publicly readable.
- Homepage, Admin, Finance, Admissions, Staff, Students and Admin Settings SPA shells HTTP 200.
- Chromium **14/14 PASS**: seven routes at desktop 1440px and mobile 390px; six protected paths per viewport show visible `Sign in to continue`; zero page JavaScript exceptions and zero horizontal overflow.
- The legacy pilot readiness verifier still reports `productionAdmission=NOT_VERIFIED` for a separate owner-controlled pilot contract. This is not evidence that the already authorized public site is unavailable.

## What is and is not live

The Web-only release provides Bengali draft weekly closure and named holiday selection, inclusive calendar-day totals, non-overlapping closed/instructional-day counting and per-term breakdown. It rejects incorrect/duplicate holidays and invalid term coverage. **It is an unsaved preview.** Neither weekend/holiday settings nor per-term counts become a published academic policy or modify attendance, timetables, exams or finance.

S06 remains **IN_PROGRESS**: still missing signed tenant/campus-scoped calendar persistence in `academics.instructional_calendar`/`academics.calendar_day`, AAL2 publication, immutable revisions/audit/CAS, governed attendance/timetable policy integration and explicit section/roster/enrollment rollover. Real authenticated Owner/Staff UAT, live tenant/role isolation and external operational alert delivery are **not verified**. No synthetic live customer transactions were executed.
