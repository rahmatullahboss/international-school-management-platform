# S07-03 — Atomic tenant release check inside canonical signed fee writer

**Review date:** 2026-12-10

**Base Main:** `3d7d44e30a1187be47311ddc277c319955753ba1`

**Disposition:** **QA-only source-pinned proposal; no Production admission, runtime rollout, migration or live finance write.** These results are from synthetic accounts on ephemeral `--network none` PostgreSQL.

## Threat and design

S07-01 provides a signed fee writer for Weekly, Quarterly and Annual cadence. S07-02 separately provides append-only, tenant-scoped allow/deny events. A separate HTTP or catalog check could be bypassed by a direct call to the existing signed PostgreSQL function. Checking approval before the financial write would also leave a revocation race.

S07-03 therefore generates one reviewable, isolated `CREATE OR REPLACE FUNCTION platform.basic_fee_demands` from the **exact previously source-pinned S07-01 canonical writer**, with one inserted fail-closed check before command-receipt replay or any finance DML. It checks advanced `fee-schedule` and `fee-generate` (`occurrenceOn`) directly in the canonical function. Legacy Monthly and One-time contracts are unchanged. The SQL is written only to `infra/database/verification/s07-atomic-writer-gate-candidate.sql`, **not** a Production migration manifest.

The guard and the S07-02 release-event `BEFORE INSERT` trigger acquire the **same tenant-derived `pg_advisory_xact_lock`**. The trigger assigns the event's effective `event_id` *after* obtaining that lock, ensuring committed approval/revocation order survives concurrent event creation. The per-tenant decision helper is changed from `STABLE` to `VOLATILE` so that a signed writer waiting for revocation to commit reads a fresh PostgreSQL snapshot after acquiring the lock. If the latest effective event is not an allow, the guarded writer returns `release-not-authorized` without creating a receipt, invoice, schedule, journal or payment.

No new runtime EXECUTE permission is added. Existing restricted runtime credentials may only access the canonical signed writer, not the release-event table or private admission helper. The source generator `tests/integration/verify-s07-atomic-writer-source.py` accepts only the exact pinned S07-01 SHA-256 `310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157` and S07-02 source SHA-256 `5579c64db59558580259e2e2f6c21908cddd5132493e2cff96201b73dd9466ab`, checks the one unique function insertion anchor and verifies identical rendered candidate bytes.

## Positive signed SQL finance acceptance

Using the actual restricted `app_production_runtime` role and signed synthetic operator sessions in isolated PG17/18:

- Before tenant allow: canonical writer rejects advanced schedule and occurrence generation.
- After one synthetic *privileged DBA-entered* allow: creates **one Weekly, one Quarterly and one Annual schedule**, then exactly **one invoice per frequency**, with total 17,500 minor BDT units each.
- A **different synthetic AAL2 approver** independently posts all three invoices, each generating canonical accounting journal lines.
- Collects **3,000 minor units per invoice** using the existing signed cashier session; readback checks **14,500 minor units due per invoice**, three payment allocations and six journal lines.
- After a synthetic deny event: new advanced schedule and occurrence-generation commands return `release-not-authorized` without additional financial activity.

These are genuine PostgreSQL signed financial-command executions, **not positive HTTP/browser UI tests**. Browser HTTP route and advanced fee UI intentionally remain closed.

## Real two-connection revocation race

`verify-s07-atomic-revocation-race.py` runs two separate real PostgreSQL connections in the Docker harness. One opens a transaction, appends a synthetic deny event and holds the tenant release lock. The other sends a signed fee-schedule command. The verifier confirms with `pg_try_advisory_xact_lock` that the lock is held before sending the request, confirms that the finance request blocks, waits for deny to commit and expects `release-not-authorized`. It then checks the absence of added invoices, journal entries or payments.

This also prevents a false-positive from buffered client output: the test synchronizes using PostgreSQL lock state, not output timing.

## Verified results

| Gate | PostgreSQL 18 | PostgreSQL 17 |
| --- | --- | --- |
| Source-pinned S07-01/02/03 SQL and metadata | PASS | PASS |
| Signed Weekly/Quarterly/Annual fee generation | PASS | PASS |
| Independent posting, partial collection, ledger readback | PASS | PASS |
| Denied before approval and after revocation | PASS | PASS |
| Real two-connection revocation race | PASS | PASS |
| Private runtime ACL and absence of new EXECUTE grants | PASS | PASS |
| Two independent cold restores, RLS/ACL/finance fingerprint | PASS | PASS |

PG18 full isolated basic-recovery run **exited 0**, including true two-connection race and both cold restores. PG17 run without additional browser tests **exited 0** for positive finance and two cold restores in an earlier run, before the separate race fixture was added. The later PG17 run with the race fixture printed all S07-03 tests and both cold-restores PASS, but exceeded the single-call limit during an extra requested Playwright browser suite; that combined run is **not a complete PASS**. Do not infer full PG17 Playwright acceptance from it. The S07-03 control deliberately makes the old S07-01 runtime source fingerprint **false**; the old source cannot be used as release admission after changing the writer.

## Not release-ready

1. S07-02's operator and reviewer keys are synthetic strings supplied by a privileged operator, not signed, authenticated or independently attested release authorization. That needs real identity-backed approval, SoD enforcement and revocation governance.
2. S07-03 is isolated QA SQL. It is **not a reviewed forward-only Production migration**, not in a release manifest, and no trusted production readiness fingerprint for the modified writer has been admitted.
3. Direct target TLS/runtime identity, live backup/restore and change-control release confirmation are outstanding.
4. Positive **HTTP/UI** authentication, role/scope isolation, idempotency, after-revoke replay, refund, cancellation and full school-wide financial UAT remain outstanding, as does Termly billing dependent on published Academic Calendar boundaries.
5. S07-01 source checksum remains intact; no source-pinned Production runtime function or Production Supabase project has been changed.

**Production mutation: none. Production deployment: none.**
