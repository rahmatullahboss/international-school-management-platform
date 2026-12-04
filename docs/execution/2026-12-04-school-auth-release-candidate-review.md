# School AUTH-14–18 release candidate audit — 2026-12-04

Source branch: `task/school-access-backend-20261203`. Functional exact verification head: `ab4521a6c9544a585ee5da1d79e67e887fdf3f5f`; subsequent changes are documentation/formatting only, with TypeScript and 14 focused tests rechecked at `b64c40e703fdb8f11addf866f1453ce0b2c45ddf`. Backend PR #224; independently edited management UX PR #222. **Release state: NO-GO; neither merged nor deployed.** Production databases and identity material were not modified by these local tests.

## Implemented canonical behavior

- AUTH-14 reactivates a previously suspended, uniquely linked ordinary staff login with dedicated `school.basic.roles.manage` permission and AAL2. It never restores a revoked or prior browser session.
- AUTH-15 creates custom `custom-*` IAM roles with empty/principal/manager/HR initial permission presets, editable through the existing school setup permission command. It creates no implicit membership assignment.
- AUTH-16 reassigns ordinary staff roles with optimistic version/expected role/reason, single-campus scope, dual membership/binding parity and old-session revocation.
- AUTH-17 accepts validated custom IAM roles in the dedicated `staff` workspace, **not** the admin workspace; limits their permissions to the reviewed ordinary-school allowlist.
- AUTH-18 grants/revokes individual permissions through one private `personal-<membership UUID>` IAM role snapshot. Private roles are non-transferable; changes revoke existing sessions. This is **snapshot access**, not live inheritance: resetting to a shared role restores its then-current shared permissions. No second authorization evaluator is introduced.
- Staff changes require canonical owner/role-manager authority, current AAL2, exact tenant/campus membership, live session, idempotency receipt and audit evidence. Operator UI must use real readback and show stale-revision errors.

## Exact-head evidence

- `env SCHOOL_BASIC_V1_HTTP=1 SCHOOL_BASIC_V1_RECOVERY=1 SCHOOL_NATIVE_AUTH=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup`: PASS. Includes AUTH-09–18, signed pupil-to-finance/attendance/exam HTTP journey, separate-instance PG18 cold restore with all-table/ACL/RLS/role parity and second restore rollback. All data synthetic, PostgreSQL network-isolated.
- `npm run ci:local -- --self-test`: PASS. Full CI plan now **requires `SCHOOL_NATIVE_AUTH=1`** in the PG18 signed HTTP/recovery gate; this prevents accidentally skipping AUTH-14–18.
- `npx vitest run --coverage --maxWorkers=2`: PASS at exact head. Previous full test run on the pre-CI-only successor candidate: 1,550 passed, one intentionally skipped (legacy external Neon test).
- Management built-browser 3/3 PASS; print built-browser 7/7 PASS; platform Playwright 101/101 PASS; SIS Playwright 2/2 PASS; finance Playwright 2/2 PASS; integrations 1/1, student support 3/3 and experience 6/6 PASS (six platform Playwright suites: 115/115). These do **not** constitute an authenticated custom-role browser session through the new `/staff` UI, which is not yet routed.
- `npm run build`, `npx tsc -b --force`, architecture/reachability, runtime secret-boundary, incident retention, projection policy, production activation template, artifacts and local CI plan self-test: PASS.
- API and Web Cloudflare Worker **production-environment dry runs** PASS; no deploy. npm audit: zero vulnerabilities. License validation: PASS for 412 packages.
- Mail transport errors return sanitized codes/status; direct console logging removed in `974f50e1`. Focused mail unit tests 6/6 and ESLint PASS.

## Remaining mandatory blockers

1. **Frontend contract:** UI PR #222 at `1671d95d1244cf270a6ab2d17fe4b6449ca446ca` lacks `staff` workspace role validation, `/staff` routing and Custom Role / role reassignment / personal permission forms. Integrate with the actual role and permission lists; no admin alias, no auth bypass. Exercise an authenticated staff session and negative permission cases across role changes.
2. **Formatting and lint:** `npm run format:check` currently FAILS (31 files); `npm run lint` FAILS (10 errors within `school-account-security.tsx`, `school-staff-invitations.tsx`, `school-staff-invitations.test.tsx`, all overlapping UI ownership). Fix issues in reviewed combined source; do not disable lint/format or lower other quality gates. Asset guidance is advisory, not a release workaround.
3. **Full local CI:** no exact combined frontend/backend `LOCAL_PASS` receipt. First merge or combine reviewed branch changes without overwriting either agent, then run clean, frozen full local CI including browser, coverage, source/secret, PostgreSQL and recovery gates.
4. **Owner-controlled production readiness:** no verified live custom-role authenticated browser smoke, production backup/recovery generation, approved migration receipts for AUTH-14–18, release rollback, signed deployment version evidence or private demo-school provisioning receipt. Do not invent credentials, seed real tenant data, or mark mail as delivered without provider confirmation.

## UI-to-backend request contracts

- `POST /auth/v1/school/setup`: action `role-create` with `code` (`custom-*`), `name`, `preset` (`blank|principal|manager|hr`), idempotency key.
- `POST /auth/v1/school/staff`: action `assign-role` with `staffId`, `version`, `expectedRoleId`, `roleId`, `reason`; or `personal-permission` with `staffId`, `version`, `expectedRoleId`, `permission`, `enabled`, `expectedEnabled`, `reason`; idempotency key for each mutation.
- `GET /auth/v1/workspace`: response role `staff`, path `/staff`, canonical capabilities array. Frontend must permit only matching routes. Each successful mutation invalidates prior staff sessions and demands renewed authentication.
- `GET /auth/v1/school/staff` and `GET /auth/v1/school/setup`: use authoritative role, version, permission and editable/read-only readback, not guessed state.

**Decision:** Keep PR #224 draft and Production unchanged until the mandatory blockers have evidence on one frozen, integrated commit.
