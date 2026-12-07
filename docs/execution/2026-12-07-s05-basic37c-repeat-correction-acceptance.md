# S05 BASIC-37C — signed immutable repeat-correction acceptance

Date: 2026-12-07. **Engineering candidate only.** PostgreSQL migrations are forward-only, separately admitted; nothing here deploys to the live school.

## One effective source, three bounded operations

- **Teacher, read:** The existing signed `correction-source` action now returns the latest visible approved subject's component value, immutable source hash, original release hash, original raw assessment version and `sourceRevision`. Only an assigned, active teacher for the specified campus, exam, subject and student can read it. A stale/unavailable publication returns a denial.
- **Teacher, request:** New `expectedSourceHash` (64 lowercase hex) is optional for an original first correction but **required after a first approved revision**. It must match the latest immutable published subject source exactly. The exam-row lock serializes the request; changed or replayed source hashes fail closed. The existing idempotency receipt is resolved before the CAS so an exact historical retry remains idempotent. Pending requests for the same assessment cannot be duplicated.
- **Independent approver, decide:** Signed AAL2 `correct-decide` remains separately permissioned, denies the original teacher or score entry actor and validates current source snapshot/hash/sequence under the same exam lock. On approval it recomputes the changed component using **the latest approved immutable source inputs**, not the old raw gradebook value. Other GPA subject outcomes use latest approved subject revisions, frozen required/fourth subject allocation and the published policy. The new immutable snapshot, normalized component inputs, source hash chain, immutable decision receipt, publication, audit record and revised GPA commit atomically.

The original score, original release, first revised score, all audit/history receipts and earlier immutable publications remain unchanged.

## Readback and UI

The staff published result readback and verified student/guardian family readback now select the latest approved **single** revision per subject using bounded lateral selects, avoiding duplicate subject rows. Student/guardian access stays scoped by verified identity, campus, linkage, valid authority and `grades.read.published`. Internal approval notes, correction actors and private drafts are never in family results.

Teacher UI shows **বর্তমান প্রকাশিত নম্বর** and the published revision number, then submits `expectedSourceHash` alongside the unchanged original release hash. The API enforces exact field names, lowercase SHA256 and strict score/reason validation. Existing first-correction clients may omit the new field for revision zero.

The academic A4 report card was browser-tested with original Written 65, first revision Written 66 and **second approved revision Written 67**; original and final revision references remain separate.

## Executed native QA (source branch)

- Network-isolated PostgreSQL **17 and 18** full BASIC-29–37C signed end-to-end: initial original Written **65**, first independently approved **66**, second independently approved **67**. Source revision **0→1→2** and hash chain verified.
- Missing or stale second `expectedSourceHash` rejected; a changed request while another is pending rejected; same-key request and decision replay exactly idempotent; self-approval denied. A rollback-isolated **competing-request** test created pending **WRITTEN and MCQ** requests against the same source on one subject, approved the first and rejected the now-stale second, with no duplicate snapshot or receipt. This tests stale-source behavior, **not true concurrent independent PostgreSQL sessions**.
- Original 65 and first 66 snapshot/evidence persisted; new published snapshot 67 created once, corrected frozen GPA **5**, no duplicate subjects in staff readback or verified signed Student/Guardian dashboards. Guardian access was verified after revision 2 and revoked to confirm denial; cross-campus access was rejected.
- Combined S05 BASIC-37C + S06 calendar candidate PG17/18: signed role/permission/credential checks and **two separate populated cold restores** with ACL, RLS/FORCE RLS and fingerprint parity **PASS**.
- Targeted API/UI/source/recovery tests **22/22 PASS**; Chromium A4 original/first/second revision print **8/8 PASS**; full repository regression **1,931 PASS / 0 FAIL / 1 optional Neon-direct SKIP**; TypeScript, lint, architecture and API/Web build PASS.

## Explicit release gates

Source merge is not a Production migration. Production Supabase may still have only BASIC-28. The ordered BASIC-29 through BASIC-37C migration chain, exact release SHA, owner-signed recovery/backup-risk decision, tenant/RLS checks, restricted Cloudflare preview/Version URLs, and real authenticated Owner, Teacher, independent Approver, Student and Guardian browser/mobile UAT remain separate requirements of Issue #306. Do **not** let a source QA claim authorize a live database write.

BASIC-37C is a single forward-only transaction. Dropping the previous one-approved-subject unique index and replacing it with one-approved-per-source is permitted **only** while all CAS, receipt, readback and app functions are replaced atomically; an error rolls back the index change.
