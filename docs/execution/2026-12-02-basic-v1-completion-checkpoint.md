# Bangladesh School Basic V1 — local completion checkpoint (2026-12-02)

## Scope and result
Basic functional implementation and isolated local acceptance complete through BASIC-23, plus CSV export. This is not production admission. Existing canonical modules reused. Scope is single-campus BDT basic school operation; no advanced feature expansion.

| Coverage | Result |
|---|---|
| BASIC-01–17 | Registration/import/correction, fees, collection and refund, student and staff attendance, private ID photo, examination routine/admit/question, school settings/branding, finance setup, role linkage, marks/marksheets, timetable, employee and student lifecycle, expense and daily report |
| BASIC-18 | Manual full monthly salary amount, staff/month duplicate guard, independent approval, cash settlement, canonical journal |
| BASIC-19 | Draft expense cancellation, independent paid expense/salary reversal and confirmed cash return; original journal retained |
| BASIC-20 | Final raw-mark correction request and independent decision, audit, version/relock; advanced grade snapshots excluded |
| BASIC-21 | Future-only basic timetable replacement; predecessor retained with shortened effective dates, conflict and stale guards |
| BASIC-22 | Disabled raw device persistence adapter; scoped enrolled identity, batch commit/replay, immutable punches and official attendance separation |
| BASIC-23 | Explicit contiguous fiscal period extension; no overlap, no invented journal, no automatic close/reopen |
| CSV | Authorized currently displayed student, dues, attendance, finance, expense, routine and finalized subject marks datasets; Bengali BOM, formula protection, limits; student guardian/phone excluded |

## Final evidence
- `SCHOOL_BASIC_V1_HTTP=1 SCHOOL_BASIC_V1_RECOVERY=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup`: exit 0, PG18.6, BASIC-01–23 migration/admission and integration coverage; native restricted runtime, parallel cash conflict, ledger parity, role and tenant guards, independent approvals, restore and rollback PASS.
- Populated separate-instance cold restore all-table/ACL/RLS/role parity and second restore rollback PASS; dump_sha256=248e6940945de70532ca743b8ac440a2a2bc8e605dbfa420e21d91fa89fe8ea4; fingerprint=0d2ff5f5a6ac9ef0b9f051bf976d8677ee0feae1ef2d15e219f50da45d4f4385. Disposable synthetic environment; not production backup evidence.
- Signed Chromium requests through real Worker guard and isolated PG18 transport: 1/1 PASS, 47495ms; same student registration, fees, cash/refund, expense, salary duplicate/payout, expense reversal, attendance, ID/photo, exam, final marks correction, future routine replacement and fiscal extension.
- `npm run typecheck`: PASS.
- `npm run build --workspace=@school/platform-web`: PASS.
- `npx wrangler deploy --env production --dry-run --outdir dist` in apps/platform-api: PASS; no deployment.
- `npx vitest run --config tests/basic-v1/vitest.print.config.ts`: 7/7 PASS.
- `npx vitest run basic-expenses-api basic-staff-marks-api basic-timetable-api basic-finance-setup-api basic-report-csv basic-device-persistence`: 14/14 PASS.
- Earlier same-turn focused HMS parser reuse, device and CSV: 34/34 PASS (overlaps latest 14, not additive).

## Deliberate limits and next release gates
- No automated payroll deductions, taxation, partial salary installment or advanced grading workflow. Basic reports export loaded scoped rows, not unrestricted server-wide data.
- Device adapter code and persistence only. Disabled by default, no public route, no production-runtime function grant, no device service credentials, no physical connection or conversion to official attendance. Future device service qualification and commissioning required.
- Full built-screen click-through, external OIDC/Neon transport, overall compact/mobile UI/UX review and final security/release review remain separate from signed HTTP acceptance.
- Existing shared dirty workspace preserved; no new commit, Main merge, production migration or deployment performed. Main reconciliation required before release. No real school data modified.
