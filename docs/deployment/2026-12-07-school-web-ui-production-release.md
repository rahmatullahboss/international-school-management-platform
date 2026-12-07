# School Management — Web UI Production release receipt

Date: 2026-12-07 (Asia/Dhaka). Scope: **Web-only** rollout to `school.ozzyl.com`; no Production API redeployment, database schema change, migration replay, or customer-data write.

## Exact tested source

- GitHub Main: `fa567f6304a2c0361ce85f1712bc7ab76d19bb6a` (PR #291 merged).
- Git tree: `1307462ebfcd029e4b7de724a0e9df45c3619362`, identical to locally tested clean candidate `4dbca0bda2d87ca75e249560f3d09364d64e786a`.
- CI: **35/35 LOCAL_PASS**, no failures; `dirtyBefore=false`, `dirtyAfter=false`, `sameHead=true`, frozen install enabled. Receipt: `.tmp/local-ci/4dbca0bda2d8-4DdaPR/receipt.json`; SHA-256 `b9c404db559c19b430830d02d4de333051a24bb74712427d8bd6fa129ba935b4`.
- Scope includes 102/102 platform Chromium (38+32+32), Management/Print browser suites, full Vitest coverage, native PostgreSQL 18 signed HTTP and separate cold-restores, security, provenance, lint, build and Production Worker dry runs.
- PR #291 fixes loopback browser fixture isolation, bounds browser CPU affinity without skipping tests, and corrects the GuidedWalkthrough auto-introduction timer race after `Skip tour`.
- Source comparison from S05 deployment code `2c10ff4908df` to this Main has **only Web application source changes**, plus tests and documentation; no API implementation or migration changes.

## Cloudflare Production

- Web Worker: `international-school-platform-web-production`.
- New active version: `be1a6e56-b0c5-4153-b5d9-461da2725a8c`, **100%** per fresh Wrangler deployment list readback; deployment recorded `2026-12-07T03:54:29Z`.
- Previous active version: `9f39b7df-d4af-40e3-83b1-307d4811a97b` (historical version remains in deployment list; any rollback is a code rollout, not a DB rollback).
- `35` new/modified static assets uploaded; exact live HTTPS entry `/assets/index-BRB2t3MN.js` matches tested local build `apps/platform-web/dist/index.html`.
- Custom domain `school.ozzyl.com`, Production `APP_ENV`, `workers_dev=false`, `preview_urls=false`, private `PLATFORM_API` service binding retained.
- Existing API remains version `77a4d5d3-cf23-443f-be9c-d5c42a4769f5`; no API redeployment.
- Actual command (from exact checked-out source): `npx --no-install wrangler deploy --env production --keep-vars --strict --message 'Web UI release from Main fa567f6304a2; exact-tree 35/35 LOCAL_PASS'`.

## Independent live post-deploy verification

- Landing: HTTP 200; native authentication readiness: HTTP 200 / ready; projection-worker readiness: HTTP 200 / ready and zero missing configuration.
- Anonymous workspace and Finance register: HTTP 401, not exposed to unauthenticated viewers.
- Real Chromium at desktop 1440px and mobile 390px: six paths per viewport, **12/12 PASS**; five protected paths show visible login UI on each viewport, zero JavaScript page errors, zero horizontal overflow.
- Live entry JavaScript exact-match check: PASS.

## Included product changes and limits

- Bengali Cashier/Invoice/Interview register UX and precise amount/mobile layouts.
- Initial S06 academic-year/1–12 term planning and safe preview UI using **existing signed** year/term commands; no new schema or writer permission. S06 remains **IN_PROGRESS**: configurable holidays/weekends, persistence, section rollover and full representative institution E2E are unfinished.
- Walkthrough Skip/auto-reopen fix.

**Not claimed:** authenticated real Owner/Staff end-to-end school writes, MFA/AAL2 acceptance in live sessions, real tenant/role-isolation UAT, populated projection event processing or independent external alert delivery. The older pilot-readiness script continues to report `productionAdmission=NOT_VERIFIED`; this is separate from the already authorized public Web rollout. No synthetic live business transactions or emergency recovery occurred during this release.
