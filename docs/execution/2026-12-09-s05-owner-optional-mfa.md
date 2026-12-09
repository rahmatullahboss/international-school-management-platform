# S05 original native Owner: optional MFA for scoped academic actions

**Engineering candidate (9 Dec 2026). Production not deployed.** This is a narrow continuation of the merged S06 original-Owner AAL1 exception (PR #343), not a general reduction of MFA requirements.

## Scope and security invariant

The original native School Owner's existing AAL1 password session may select a grading policy for the Owner's own draft exam and, with a still-granted `academics.marks.approve` role permission, access S05 component approval/review, publication and correction decisions. The approved original-Owner predicate `iam.is_native_school_owner_session` verifies native enrollment provenance, live unrevoked session, linked membership and role, original admin binding and MFA-unenrolled credential. No forged AAL2 authentication or caller-supplied role assertion is admitted.

For `marks.approve`, the original Owner path accepts only when the central permission evaluator says `step-up-required` (indicating the relevant role grant exists but AAL1 lacks required assurance), and the verified original Owner predicate is true. Any revoked grant, AAL1 Staff/Admin/Teacher, stale session or other tenant remains denied. Normal AAL2 approver flow is unchanged. Finance approval, role-management privileges, generic exam publication and independent teacher score entry are *not* given any new exception. Existing exam role/assignment, tenant/campus, immutable result, request/decision separation, idempotency, CAS and audit checks remain.

## Changed source

The pre-production S05 migrations BASIC-29, BASIC-31, BASIC-33, BASIC-35 and BASIC-37C add only the owner-scoped permission branch; BASIC-30/32/34/36/37A/37B and S06 sources are unchanged. The pinned 13-step S05→S06 release manifest records their updated SHA-256 bytes without modifying migration IDs/order or signed runtime-function counts.

The account-security page explains the new academic scope without claiming that unrelated sensitive commands are available to AAL1. Native MFA remains opt-in. This implementation does **not** make every existing S05/School feature usable without MFA; existing older exam-publish and separate financial/role operations can still require AAL2.

## Verification and release

`tests/integration/verify-s05-native-owner-optional-mfa.sql` creates a synthetic *actual* original native Owner and AAL1 session, checks canonical rights and disallowed unrelated approvals, exercises school setup plus signed grade-policy publication/selection and idempotent replay, and rolls back all rows. The isolated S05 runner invokes this fixture when `SCHOOL_S05_OWNER_MFA_QA=1`. Existing signed S05 publication/correction, concurrency, RLS/ACL and cold-restore tests remain authoritative; passing an Owner synthetic case does not establish real Teacher/Owner post-deployment UAT.

**Release status remains NO-GO** until Owner-approved source-pinned live schema migration, release risk admission, exact API/Web deployment and authenticated owner/teacher/guardian acceptance. The currently connected Supabase database remains authoritative; do not apply source candidates via an ad-hoc SQL connection or call a risk waiver a restore PASS.
