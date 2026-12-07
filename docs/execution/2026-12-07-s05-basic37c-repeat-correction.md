# S05 BASIC-37C — signed atomic repeated correction

Date: 2026-12-07. **Source-candidate only until admitted and independently reviewed.** Requires ordered BASIC-29 through BASIC-37B. No live production migration/deploy.

## Scope and authority

Teacher continues to use the existing signed `correct-request` endpoint, exam row lock, current subject assignment, campus, staff status, membership and prior release SHA. The optional `expectedSourceHash` is backward-compatible for the original published source (revision zero); it is **mandatory** for a second or subsequent correction. The server checks it against `academics.basic_exam_component_effective_source`, the actual latest **approved and published** immutable snapshot/hash, never against client-provided version alone. Old assessment result, original release and earlier corrections are not mutated.

The pending request source fields introduced in BASIC-37B are verified against the server source; a private BEFORE INSERT trigger rejects stale/injected source snapshot/hash/sequence. BASIC-35's once-only unique index is replaced **atomically** with an approved-per-source-snapshot index and guarded trigger; all earlier approved revisions remain auditable. The existing independently authenticated AAL2 approver signs a decision under the exam-row lock, rechecks the request's exact source snapshot/hash/sequence, recomputes every component from that effective source, recalculates the frozen school policy, then writes one new grade snapshot, its inputs, publication, immutable revision receipt, canonical decision, outbox/audit evidence and signed replay receipt in one transaction.

The GPA aggregator reads the latest **per subject** revision for other subjects using `LATERAL ... ORDER BY revision_seq DESC LIMIT 1`, preserving the exact Required/Fourth subject allocation and avoiding duplicate joins. The approver's published result and Student/Guardian verified-family readback use the same latest-per-subject rule; published report card reflects only the effective newest score and GPA, with original/previous SHA provenance preserved. Tenant and family authorization are unchanged. Noncurrent pending requests are never approved; an independent approver can reject them without writing an unnecessary snapshot.

The migration has **one receipt**, nine complete source-compatible function replacements, one constrained indexed per-source approved decision and no new app runtime direct table grants. It must be applied with `--single-transaction`, not piecemeal.

## Executed isolated evidence

- PostgreSQL 17: signed original Written 65 -> first correction 66 -> second correction 67, revision SHA and snapshot chain, Teacher source hash, independent AAL2 approval, exact-key replay, stale hash rejection, verified student readback, GPA 5 and immutability: PASS.
- PostgreSQL 17: third correction Written 67 -> 0, grade point 0 and GPA failed; earlier 65/66/67 snapshots untouched: PASS.
- PostgreSQL 17: parallel pending MCQ/Written against one published source; approval of Written advances source, stale MCQ approval denied, independent MCQ rejection allowed without any extra grade snapshot: PASS.
- PostgreSQL 18: complete BASIC-29 through BASIC-37C + isolated S06 Calendar combined admission, runtime credential check and two independent cold restores with ACL/RLS/role parity: PASS.
- Focused browser/API/migration source Vitest **26 PASS**. Main-integrated full Vitest **1,889 PASS / 0 FAIL / 1 external Neon-direct SKIP** (including S09 print/export changes), TypeScript, full lint, architecture checks, and API/Web production builds **PASS**. The merged-tree integration was checked against Main `15f530ba` with no conflict.

## Release boundary

Supabase PostgreSQL 17.12 currently has no BASIC-29 through BASIC-37B receipts. Source merge is **not** permission to run BASIC-37C on live; issue #306 requires ordered production migration with safe recovery/rollback limitations, verified owner and least-privilege staff session acceptance, student and guardian real-account UAT, tenant isolation/security and bounded pilot audience. The one-time guard is changed only by the full atomic migration after prerequisites, not in current Production.

Related: GitHub #305 repeat-correction engineering and #306 Production admission.
