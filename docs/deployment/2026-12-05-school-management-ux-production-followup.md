# School Management — UX follow-up deployed to Production

Date: **2026-12-05** (Asia/Dhaka). Release scope: responsive Management-first Basic V1 Web UI refinements. This is a factual execution receipt, not a proxy for authenticated human Owner/Staff UAT.

## Exact source, tests, and immutable receipt
- GitHub Main and exact clean tested source at deployment: `c683b4e6cf2bb8799f433ddacd062fcf61099f72` (PRs #261 and #262 already merged).
- Clean isolated source worktree `.ai-bridge/release-owner-pilot` was updated by fast-forward from Main, no changes or untracked source files.
- Exact-source **Local CI: 35/35 PASS, 0 FAIL, `LOCAL_PASS`** in `.tmp/local-ci/c683b4e6cf2b-pry48P/receipt.json`. The runner confirmed `dirtyBefore=false`, `dirtyAfter=false`, `sameHead=true`.
- Receipt SHA-256: `16dbf1a605edaadee6d18a4050b8c98d66cb93a4c6907128934c1d0813eaf57a`.
- Coverage includes frozen install, format/lint/typecheck, secret/architecture/activation policies, unit coverage, Web build and bundle integrity, isolated PostgreSQL 18 signed HTTP + double cold restore, persona/admissions/mobile/security, Cloudflare API+Web dry-run, browser platform shards 1–3, SIS, Finance, Integrations, Student Support, Experience, Management, Print, dependency audit/licenses/provenance.
- Verified `origin/main` remained the identical tested source SHA immediately prior to production Web promotion.

## Scope of release
New responsive Staff Attendance, Student Lifecycle, Management Settings navigation, Reports/CSV clarity and associated mobile management presentation. Between previous live source `0f3a8ba3a1ee366b0e28e4968958e99a14f707aa` and this source, **no changes in `apps/platform-api/` or `infra/database/`** (API/database refactor or extra migration not required); eight source paths under `apps/platform-web/` changed.

## Production Web deployment
Command executed from this exact clean candidate: `npx --no-install wrangler deploy --env production --keep-vars --strict` from `apps/platform-web`.
- 36 new or modified static assets uploaded successfully.
- Worker: `international-school-platform-web-production`.
- Custom domain `school.ozzyl.com`.
- Exact deployed Web Worker version: **`08be50e2-fe85-4efb-a92c-8ed47fe90f8f`**, observed cloud deployment UTC **2026-12-05T06:48:56Z**, **100% live traffic**.
- Prior Web version retained for code rollback: `5b629cb2-75fc-4d65-acb7-5b99a4807dfa`.
- Existing API still serves 100% at **`19c15681-8056-4c56-aaa4-480e4e3f9a6b`** (unchanged by this Web-only rollout). Existing private `PLATFORM_API` Worker binding retained.
- No new production DB migration; read-only school PostgreSQL verification found 111 application receipts, AUTH14–18 5/5, BASIC-25 1/1, and the pagination function present.

## Actual post-deployment live smoke and browser evidence
- Landing `/`: HTTP **200**; static JavaScript entry asset in live HTML **matches** the tested local `dist/index.html` entry asset.
- `/auth/v1/native/readiness`: HTTP **200**, `ready=true`.
- `/auth/v1/database-credential/readiness`: HTTP **200**, `ready=true`.
- `/auth/v1/runtime-projection-worker/readiness`: HTTP **200**, `state=ready`, 0 missing configuration.
- Unauthenticated `/auth/v1/workspace`: HTTP **401**, denied.
- Public SPA shell routes `/admin`, `/finance`, `/admissions`, `/admin/staff`, `/admin/students`: HTTP **200**, not a claim of role-authorized business data.
- Live Chromium **desktop 1440×900** and **mobile 390×844** on homepage: HTTP 200, no JavaScript page errors or horizontal overflow.
- Live Chromium mobile on the five listed protected SPA routes: HTTP 200 shell with **login UI shown**, no JavaScript page errors or horizontal overflow; no credentials or protected records supplied. The initial `networkidle` navigation timed out on these routes, but `domcontentloaded` navigation rendered successfully; do not mischaracterize a `networkidle` timeout as a verified feature failure.

## Remaining explicitly human and operational work
- Authenticated Owner/Staff real desktop/mobile journeys (admissions, finance/cash, staff attendance, lifecycle, reports, settings), MFA/AAL2 and role/tenant denial, password reset and session revocation with actual credentials.
- Actual projection Cron execution, external alert delivery and incident/recovery drill rather than only readiness/cron configuration.
- Owner will conduct real UAT after release as already authorized; no fictitious signoff, simulated credentials, or claimed independent security certification.
- User explicitly declined a separate Cloudflare Access app for public-site deployment; native email/password, JWT, scope/permission gates and database ACLs remain enforced. No extra ceremonial activation gate was added.

Rollback can switch only the Web Worker to the preserved previous version; no DB rollback is required for this Web-only update. Both versions should remain auditable in Cloudflare deployment history.

Canonical tracker: https://github.com/rahmatullahboss/international-school-management-platform/issues/227
