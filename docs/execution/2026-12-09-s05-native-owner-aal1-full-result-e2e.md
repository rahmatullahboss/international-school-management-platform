# S05 — Original native Owner AAL1 full result/correction acceptance

**Release state:** isolated engineering acceptance only; no change to Production database, login identities, Cloudflare Workers or user/student records.

## Why this fixture exists

Main PR #345 created a narrowly scoped MFA-optional path for the original native School Owner, and PR #347 explicitly preserved AAL2 for every other marks approver even if generic permission assurance drifts. Prior automated checks confirmed the original Owner's AAL1 grade-policy selection and the component authorization gate, but not **actual signed result finalization and repeated correction** by that Owner. Existing S05 publication/correction E2E covered an independent synthetic AAL2 Admin, not the Native Owner's AAL1 session.

## New signed PostgreSQL acceptance

`tests/integration/verify-s05-original-native-owner-full-e2e.sql` runs **only in an isolated PostgreSQL 17/18 Docker fixture** after the source-pinned S05 11/11 migration rehearsal. This new test is opt-in via `SCHOOL_S05_OWNER_MFA_QA=1` plus `SCHOOL_S05_OWNER_FULL_E2E_QA=1` and the existing isolated `SCHOOL_REVIEWED_RELEASE_RUNNER_QA=1` gate. No production connection is allowed by the runner.

The entire fixture is wrapped in one `BEGIN … ROLLBACK`, including native enrollment, separate identities and student records. It uses the genuine Native enrollment and password-only AAL1 login command and the verified `iam.is_native_school_owner_session` proof, *not a forged AAL2 session*. It then creates a separate signed AAL1 Teacher and an authorized, **different AAL2 Admin** inside the same synthetic school. Identity/roster prerequisites are fixture-only direct SQL; academic operations use the real signed API-facing database functions.

The sequence checks:

- Original Owner sets up own school's year, term, curriculum, section, versioned grading policy and draft exam.
- Owner **cannot** publish the generic exam from AAL1. The independent AAL2 Admin publishes that exam, preserving the existing `academics.exam.approve` assurance boundary.
- Owner AAL1 binds the grading policy and prepares component assessment. Independent Teacher enters the actual score **65**; Owner cannot impersonate a Teacher to save marks.
- Teacher cannot approve; original Owner AAL1 obtains immutable evidence hash, finalizes the actual result, replays it idempotently and reads the frozen score/GPA (4).
- Teacher requests correction **65→66**, cannot self-approve; original Owner AAL1 reviews and approves it with a signed correction decision and idempotent replay.
- Teacher requests revision **66→67** using the immutable source revision hash; original Owner AAL1 approves and reads revision 2 with score 67/GPA (4).
- The canonical ledger contains three immutable grade snapshots and exactly two approved correction receipts, including the original publication. All synthetic rows roll back.

The script does **not** claim native Owner AAL1 can execute other AAL2-only commands such as generic exam publishing, Finance approvals or role management. It does **not** establish real browser/HTTP Owner UAT on Production, real Teacher/Approver provisioning, online Student/Guardian readback, database migration admission or recovery readiness.

## Remaining Production requirements

Connected Production PG17 remains authoritative. Source-pinned S05 migrations BASIC-29→37C must be applied in order with verified School target, TLS and signed deployment authorization. After exact reviewed API/Web rollout, perform real authenticated Native Owner AAL1, Teacher/independent exam publisher, Student and verified/revoked Guardian acceptance, retain rollback/recovery-risk evidence, and update release tracker issue #306. Never treat isolated `ROLLBACK` as a Production backup/restore.
