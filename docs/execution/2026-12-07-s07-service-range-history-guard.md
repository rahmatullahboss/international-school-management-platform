# S07 — Canonical invoice service-range and history guard candidate

Base Main: `bc0bf6064962158913342a0a5123321f12761f71`.
Status: verification-only candidate; no production migration or signed writer change.

The existing BASIC fee writer already uses per-student locks, canonical invoices/lines and monthly or once-per-academic-year business keys. The new candidate adds nullable explicit service-range provenance on existing invoice lines, no parallel fee master. Existing rows are not backfilled. Advanced provenance must be complete, bounded, linked to an assignment and match the occurrence-key date; an existing line cannot be rewritten into advanced history. Advanced lines cannot be updated/deleted.

The private history guard scopes the lookup to tenant, legal entity, account and fee item. A legacy monthly or opening-due key covers the entire calendar month conservatively. Explicit ranges compare inclusive endpoints, and adjacent non-overlapping ranges remain valid. Unknown/unclassified/once-per-year history requires review rather than guessing; overlapping voided invoices also require review. The guard returns only clear/overlap/review and grants no runtime permission. It is VOLATILE so a READ COMMITTED caller can take a fresh snapshot after the existing per-student transaction lock.

## Evidence

```sh
SCHOOL_S07_SERVICE_RANGE_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh fees
```

Two successful isolated PostgreSQL 18.6 runs; final run used canonical signed BASIC-03 generated monthly, one-time and opening-due fixtures, a synthetic advanced draft, overlap/adjacency cases, cross-account and invalid scope checks, immutable-line mutation denial, voided review, and private function ACL assertions. Existing office registration, cashier concurrency, cash collection, monthly/one-time fee generation/replay, independent posting, equity and ledger parity passed. Candidate DDL and synthetic advanced draft rolled back together; no manifest change.

## Remaining work

The helper is not a database-wide exclusion constraint and cannot authorize or guarantee duplicate-free writes alone. The effective BASIC-15 signed writer must call it under the existing per-student lock, with authoritative account and fee item, after exact replay handling, in READ COMMITTED or a properly retried serializable transaction. Both legacy and new writer paths need overlap enforcement. Add canonical parent invoice provenance protection and validate invoice/assignment ownership, amount and occurrence readback on exact replay. Complete forward-only migration, quarterly frequency schema, signed HTTP contract and real two-connection concurrency, tenant and restore tests before activation. Termly, fee UI, real recurring invoice generation, and production acceptance remain pending.
