# School V1 owner access and UX — P0 acceptance

Tested executable candidate: 564e10463061a2289f6ce1d5e88efed928149ead.
Previous Main: c08f278303c9b8be154718c8ea78a1fe27c4ac06.

## Implemented
- Native original verified owner AAL1 exception scoped to routine school setup, branding, staff list/create, controlled invitation and initial finance bootstrap. Existing MFA, privileged grant editing, fiscal extension, linked-staff updates and independent approvals remain guarded. No assurance relabel.
- Dedicated cashier role uses canonical membership, four least-privilege grants and finance workspace family. No salary, expense/approval or school settings grant by default.
- Unified new/existing staff invitation form, stable retry key and partial-failure guidance. Existing Resend and staff master reused.
- Mobile dashboard compact controls, finance configuration/error states, role-aware links and first-run checklist from canonical setup data. Existing role permission editor retained with clear high-security guidance.

## Verification
- Exact functional candidate typecheck PASS, full Vitest 1540 passed / 1 skipped (external Neon test), build PASS.
- Isolated PG18 rehearsal on d33308f (same SQL as executable candidate) PASS, including AUTH-13, native owner finance bootstrap, cashier own-shift open/close, cross-school close/invitation denial, four-grant capability boundary, prior MFA/invitation/reset regression, existing Basic fee/receipt workflow and runtime privilege readiness. Duplicate SQL from earlier unshipped development commit was removed; latest canonical function definitions preserved.
- Built candidate Chromium with isolated mocked workspace/API at 320/390/768/1280 px: dashboard and integrated staff form no horizontal overflow; cashier option present; empty school readiness derived from response. This is not an authenticated live-browser test.

## Remaining after P0
- Authenticated live owner and new cashier invoice-to-receipt acceptance; no real tenant data written by test.
- Custom role creation, individual overrides, explicit role reassignment/reactivation and expanded admin/principal/manager/HR presets need reviewed canonical scope. Existing role permission editor still requires AAL2.
- Full module-by-module mobile/desktop UX, role-specific acceptance and guardian/student workflow audits.
- Performance budgets remain advisory per owner.

Production migration/deploy must use exact Main and verify restricted runtime privilege count and public grants. No release status inferred from test-only evidence.
