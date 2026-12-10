# S07-02 — Tenant-scoped append-only release decisions (verification candidate)

**Reviewed:** 2026-12-10

**Base Main:** `4dbab2efe0cfd44160cf96b0aea954d4c65a8692`

**Disposition:** **ISOLATED QA CANDIDATE ONLY.** No production migration manifest, no released HTTP flag, no user-facing activation and no deployed financial write. This is a proposed foundation for an independently controlled release process, not its completion.

## Why it is required

The S07-01 recurring-fee migration's signed writer and schema-readiness probe can be present without any authorization to enable Weekly, Quarterly or Annual billing for a particular school tenant. Treating a database receipt alone or a request/environment flag as permission would activate fee writes without a tenant's approved release decision. The existing HTTP handler correctly stays closed.

## Isolated S07-02 candidate

`infra/database/verification/s07-tenant-release-admission-candidate.sql` proposes:

- Strict prerequisite: exact S07-01 migration receipt, absent S07-02 receipt and absent pre-existing S07 release-event table.
- A tenant-scoped release-event ledger with ordered `event_id`, immutable events, duplicate-rejecting `event_token`, `allow/deny` decision, exact SHA-256 pin of S07-01, distinct nonblank operator/reviewer identifiers, reason and timestamp.
- A private deterministic read-only `platform.s07_tenant_release_admitted(tenant_uuid)` predicate returning the latest effective decision for that tenant. Zero decisions, another tenant's approval and an appended denial all return `false`.
- No direct table `SELECT` or any `INSERT/UPDATE/DELETE` grant to `app_runtime` or `app_production_runtime`. **The new function is also private from both runtime roles.** This preserves the existing exact Production runtime EXECUTE allowlist; an independently approved future HTTP admission rollout must establish its own reviewed read-only access without widening privileges accidentally.
- Append-only BEFORE UPDATE/DELETE trigger and an opt-in isolated QA-only S07-02 migration receipt.

The candidate is pinned to source SHA-256:

`5579c64db59558580259e2e2f6c21908cddd5132493e2cff96201b73dd9466ab`

The offline `tests/integration/verify-s07-tenant-release-source.py` verifies that exact hash, required safety clauses, in-memory tamper rejection and absence from database migration manifests.

**Not yet a signed operator workflow:** `operator_key` and `reviewer_key` are constrained *identifiers supplied by the privileged release operator*, not cryptographic signatures, verified named users, or identity-backed independent approvals. A privileged DBA can impersonate those strings. A production admission controller must bind actual reviewed identities, independent attestation, authorized tenant, source digest, effective timing, revocation/incident response and operator audit before this design may be used to enable financial writes.

## Tested isolated behaviour

In the network-disabled Basic V1 PostgreSQL harness, S07-01 first passes existing source-pinned migration, history-risk, immutable fee and catalog checks. Then optional `SCHOOL_S07_TENANT_RELEASE_QA=1` applies S07-02 within one transaction and runs `tests/integration/verify-s07-tenant-release-admission.sql`, checking:

- No admission before approval;
- Two tenants remain distinct;
- A synthetic allow event permits only its tenant to the *privileged test inspector*;
- Wrong S07-01 SHA-256, self-review, duplicate event token and UPDATE/DELETE history rewrite are rejected;
- A second append-only deny event revokes the first approval;
- No runtime table access and no runtime execute privilege on the new helper.

The tests persist only synthetic allow and deny events in the disposable database. Read-only `verify-s07-tenant-release-restore-postflight.sql` confirms their ordering, effective denial, ACL and trigger after the source check and each of **two independent cold restores**, using the existing all-table/data/roles/RLS/ACL fingerprint harness.

| Check | PostgreSQL 18 | PostgreSQL 17 |
| --- | --- | --- |
| S07-01 proposed release shape and quarterly posted finance parity | PASS | PASS |
| S07-02 isolated QA candidate source and schema | PASS | PASS |
| Tenant isolation, deny-after-allow, duplicate and wrong-pin rejection | PASS | PASS |
| Append-only and restricted runtime ACL | PASS | PASS |
| Existing production-runtime credential allowlist | PASS | PASS |
| First and second independently restored copies / source drift | PASS | PASS |

Both isolated full BASIC setup runs completed successfully. Nothing from the S07-02 test was applied to the connected School Supabase project or any live database.

## Release work still required

1. Independent review and **actual signed** operator/second-approver admission evidence, including a tenant-scoped revocation policy.
2. Reviewed **forward-only production S07-02 migration** and explicit release-manifest admission after S07-01 is separately authorized, with a real target backup and verified independent restore.
3. Authoritative runtime identity check, source-pinned schema-readiness, effective tenant decision and **atomic enforcement inside the signed financial writer**; a separate pre-query plus write has a revocation race and is not sufficient. The current UI/HTTP runtime deliberately remains disabled for new cadence.
4. Positive signed HTTP/Browser Weekly/Quarterly/Annual financial E2E, including approval, collection, refund, idempotency, role/tenant isolation and post-revocation rejection. Termly billing additionally requires published academic-calendar term identity.
5. Final release controller/credential/TLS review and authorized Production deploy.

**Production changes: none.**
