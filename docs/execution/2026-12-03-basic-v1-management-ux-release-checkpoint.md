# Basic V1 management UX release candidate — 2026-12-03

## Scope

Complete the approved Bengali desktop-first and mobile-responsive Basic V1 office workflows, without introducing advanced modules or commissioning devices. Preserve canonical identities, ledger and approval semantics, tenant boundaries, independent correction and print behavior. BASIC-24 adds a read-only server-authorized management projection, not parallel business data.

## Candidate base and evidence

GitHub Main base: `97d55cca78b97f4f2241a450cdd186dff4320094`. Assemble only the reviewed management implementation, targeted test, migration and documentation files on that base. Shared local worktree also contains unrelated changes; do not publish those, overwrite them or treat the dirty worktree as an exact clean release.

- Earlier focused regression: 56/56; final impacted rerun: 30/30, including specialist navigation and permission-aware dashboard visibility.
- Final TypeScript and production web build: PASS; management Chromium: 2/2 PASS, desktop/mobile synthetic fixture and built SPA; print acceptance: 7/7 PASS.
- `SCHOOL_BASIC_V1_HTTP=1 SCHOOL_BASIC_V1_RECOVERY=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup`: exit 0, 120128 ms; isolated PostgreSQL 18.6 BASIC-01–24 migrations, canonical domain checks, runtime login privilege guard, tenant/read permission tests, populated separate-instance cold restore and second restore rollback PASS.
- Recovery fingerprint: `b71647b3881ef43242f4639fe7cbf4aab9b7351b27de6dc6cadaadc212032605`; isolated dump SHA-256: `14314e222879ebdcd3e1cd9e5571c10366893e7b115d7845c220c84bc0c11c7a`.
- Signed HTTP browser scenario: 1/1 PASS, including management dashboard and student finance, corrected attendance and finalized/corrected results, office/teacher/anonymous denial. This uses the actual Worker guards with an isolated SQL transport, not external OIDC or production database.
- Production API Wrangler dry run PASS, not a deployment.
- Restore receipt-count fixture updated to 24; approval-only HTTP denial retained, then additional fixture grants applied only for management reads.

## Release admission

Local acceptance is not live admission. GitHub candidate must pass required checks against its exact tree before Main promotion. The staging readiness probe was fail-closed: provider metadata, endpoint origins, client credential, transaction/session signing keys and projection database binding were not configured. No production configuration, current DB migration receipt, live authenticated acceptance, deployed version or production rollback receipt has been verified. Do not infer production credentials from staging or expose secrets. No real student records or deployment were used in the above local tests.
