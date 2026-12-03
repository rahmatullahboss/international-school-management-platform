# School setup defaults and demo-data handoff

Baseline: f1c2d1145209da238f2a2932666e98088148f2ef. Functional defaults candidate: 58314d1b5a1da0642c34763b05857bc2ffd6c18d.

## Editable defaults
Existing native signup provides BDT, Asia/Dhaka and Main Campus. Finance setup already suggests calendar-year dates and document numbering prefixes. The setup form now suggests the campus calendar year for the first academic year only, first term within a single unambiguous year, general curriculum, school program with editable grades 1–10, common subject choices, existing 40-student capacity, and DAILY attendance policy version 1. Existing data is not overwritten; multiple reference choices require deliberate selection. Defaults are suggestions, not official curriculum or fee values. No database writes until the existing authorized save command is submitted. No new IAM/finance masters.

TypeScript PASS; focused tests 10/10 PASS. Changes confined to functional defaults and existing setup inputs. UI/design agent should integrate this branch rather than duplicate its logic. Production unchanged at this checkpoint.

## Demo tenant
Proposed private test school: Ozzyl Demo School — TEST ONLY. Separate tenant, synthetic data only, no access to real tenants. Distinct owner, cashier, accountant, teacher and office-staff accounts with unique random passwords, using reserved non-deliverable example.test addresses. Seed through canonical native enrollment, staff/invitation acceptance, school setup, finance bootstrap and student register procedures. Do not falsely mark invitations as email-delivered. Initial sample: 1 academic year, 1 term, 1 curriculum, 1 program, 1 section, 1 subject, 4 staff, 6 students, teacher assignment and attendance policy. Never forge AAL2 or financial approvals. Never commit passwords, verification digests or database credentials. Keep demo credentials private and rotate or disable after testing.

Production preflight: 105 migration receipts; zero matching demo accounts or named demo schools. Credential provisioning was blocked by secure tool boundary; no successful seed receipt and no verified demo login. No existing user credentials altered. Authorized deployment operator must provision via the standard secure workflow before handing demo credentials to the UI agent. Remaining backend: custom roles, per-user permissions, reactivation/reassignment, principal/manager/HR presets, connected cashier invoice-to-receipt acceptance.
