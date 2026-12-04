# Management-first — admission read safety and audit checkpoint

Previous committed branch HEAD: `8279507`. Same existing PR #222, no new branch, no production changes. Owner scope: Management/Admin/Cashier/Admissions first; do not redesign separate guardian/student/teacher portals until Management release acceptance.

## Verified changes

- Admissions Office Students has read-loading and read-error feedback separate from write outcome; explicit, non-mutating retry.
- During list refresh, create, correction and CSV import mutations are blocked while old list data may remain visible. Failed read removes stale authorized rows, and empty/denied data no longer renders a misleading table.
- Search with a different query clears previous selected edit, profile, section filter and list to prevent context carryover.
- Correction submission requires a current authorized student roster ID and exact revision in the latest loaded list; stale revision refuses submission before HTTP write. Existing server-side optimistic locking, campus/tenant boundaries, audit, registration and CSV import contracts remain authoritative.
- Existing successful registration/correction payloads unchanged. New synthetic mounted tests cover denied read → retry and delayed refresh with a changed student revision → zero writes.
- Auth gate investigation: root `tsconfig.lint.json` includes both Workers and DOM type environments; running `tsc -p tsconfig.lint.json` shows incompatible DOM definitions in tests and `Buffer` is typed as `any` in the affected security files. Using the platform API tsconfig or enabling parser project service did not remove the existing Buffer lint diagnostics. Importing `Buffer` explicitly did not remove them either and was reverted. No auth cryptography, password policy or lint rules were changed. `school-native-routes.ts` and `native-school-account.tsx` require an authorized security-reviewed edit path; do not bypass redaction/editor safeguards.

## Exact candidate evidence

- Full Vitest 288 files passed, 1 skipped; **1562 tests passed, 1 skipped**. The Neon direct integration test is not configured.
- Focused Office Student and Management interaction tests: **31/31 PASS**.
- Built Chromium Management and Public browser tests: **3/3 PASS** with synthetic accounts, including existing cashier and expense acceptance.
- TypeScript, scoped ESLint for changed code, production platform-web build, experience integrity, architecture/reachability and execution artifact validation: **PASS**.
- Repository-wide `npm run lint`: **FAIL, 58 existing errors** concentrated in `school-mfa.ts`, `school-password.ts`, `school-native-routes.ts` and `native-school-account.tsx`. No bypass or waiver. 
- Previously completed isolated PG18 cash/fees/setup acceptance retained from `2026-12-04-management-first-expense-fees-pg18-acceptance.md`; not rerun for this UI-only slice.

## Open release criteria

Authentication lint resolution using a reviewed environment-specific TypeScript/ESLint program and authorized edits where required; complete Admin/admissions visual and accessibility audit, role-scoped authenticated HTTP/DB tests, exact release candidate gates, then Main merge/deploy and live verification. **No GO / ProductionReady claim**.
