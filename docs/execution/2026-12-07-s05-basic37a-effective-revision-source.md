# S05 BASIC-37A — Effective immutable correction source (read-only)

**Date:** 2026-12-07. **Release type:** forward-only private migration candidate; source integration only. Do not imply repeated correction is implemented or allowed in Production.

## Existing production-safe boundary

BASIC-35 deliberately permits only **one approved correction per (tenant,exam,student,subject)**. Its unique index and the already-revised guard **remain unchanged**. The original published gradebook snapshot/assessment result, first approved revision, original release hash, reporting lock, canonical Gradebook publication and Student/Guardian BASIC-36 projection remain untouched.

## New implementation

`academics.basic_exam_component_effective_source(tenant,exam,subject,student,code)` is a **SECURITY INVOKER, STABLE, read-only** function with **no PUBLIC/app_runtime/app_production_runtime EXECUTE**. It returns null for invalid tenant, exam, subject, student or component and for source publications that are unavailable or expired.

It derives the exact original frozen grade snapshot and component `assessmentId`/`resultVersion`, then prefers the **latest published, approved immutable correction** for that subject. The effective score/state are read from `gradebook.grade_calculation_input` for the effective snapshot, **not** from the original mutable score. The result is a bounded internal read contract: snapshot ID, current source hash and global revision index, original release hash, original assessment version, component score/state/max marks and `readOnly: true`. No update, delete, inserted decision or new privileged application command is introduced.

This is the CAS source needed by the future correction writer; it does not itself authorize a correction.

## Executed acceptance

- Isolated PostgreSQL 17 / 18 migration and signed synthetic BASIC-33–36 E2E **PASS**.
- Student roll 2 original Written 65 -> first approved Written 66; new helper returned **66**, revision **1**, and the approved revision SHA (not original release SHA).
- Unchanged student roll 3 returned Written **60**, revision **0**, and original release SHA.
- Cross-tenant/invalid component fail closed; no direct function EXECUTE for runtime or PUBLIC; no new grade calculation snapshot inserted.
- Two independent populated cold restores on each PostgreSQL version **PASS** with fingerprint, role, ACL and FORCE RLS parity.

## Next separate BASIC-37B work — not complete

Add a signed teacher-source effective CAS hash and an immutable revision-source link; allow a second request only against the exact latest approved subject snapshot, with an independent AAL2 approver; compute component inputs and frozen GPA against **the latest effective subject inputs**, never original-only values; preserve every previous receipt and snapshot; revise Gradebook/Student/Guardian readback to latest-per-subject joins with no duplication. Regression must include 65 -> 66 -> 67, stale second request rejection, independent review, two concurrent requests, rejection, third-party/tenant denial, PG17/PG18 and Chromium. Do **not** remove the BASIC-35 unique index/guard until the full CAS/readback/migration replaces it atomically.

Production Supabase 17.12 was read-only checked previously: BASIC-29–36 are not admitted, so BASIC-37A also remains unadmitted until the separate production release gates in issue #306. Owner's backup-risk waiver is not security admission.
