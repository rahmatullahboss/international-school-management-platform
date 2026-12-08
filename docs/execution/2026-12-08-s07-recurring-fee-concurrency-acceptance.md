# S07 — Real two-connection recurring fee admission race

**Main base:** `0c6aa48909170f01f64dc04b5b025a97d5ef8d37`.

**Scope:** Isolated verification only. Does not add a migration, grant, operational billing UI, public HTTP API or release authority.

## What is exercised

The test uses two **separate PostgreSQL connections and real overlapping transactions**, not two calls within a single transaction or mocked database results. It prepares two canonical fee items for the signed fee writer and synthetic schedules in the same section. The additional overlapping weekly/quarterly schedule is inserted as a synthetic conflict fixture because the signed fee-schedule creation path itself refuses overlapping active schedules for one item; the purpose is to prove the **invoice-generating writer** handles pre-existing ambiguous schedules.

- **Same schedule race:** Two requests use the same weekly schedule, student and occurrence with different idempotency keys. First connection creates one draft and holds its transaction; second connection enters an observable PostgreSQL Lock wait. After release, second returns the canonical existing invoice. Exactly one invoice, one assignment, two command receipts and zero journals.
- **Different schedule / overlapping service range:** First connection creates a weekly draft; second concurrently requests quarterly for the **same student/fee item and overlapping period**. Lock wait is observed. First creates one invoice; second returns `basic-fee-range-review`. Exactly one invoice, one assignment, one command receipt and zero journals. An invalid competing request must not leave a success receipt.
- **Receipt and idempotency:** Original first command replay returns `replayed=true`; changed payload on its existing key returns `conflict` and is not accepted.
- **Baseline:** Remaining BASIC setup integration and financial regressions run through the same disposable database and pass.

## Commands and measured results

```bash
SCHOOL_S07_CONCURRENCY_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_CONCURRENCY_QA=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

**Both commands exited 0**: PostgreSQL 18.6 image and PostgreSQL 17 image respectively. Both observed a first-worker sleep/transaction hold, a real second-worker PostgreSQL Lock wait, one canonical draft per item, expected existing/review result, required command-receipt counts and replay conflict. Rejected requests created no financial journal. Full isolated BASIC setup completed after the race verification on both versions.

The test runs only when `SCHOOL_V1_PG_CONTAINER` and `SCHOOL_V1_PG_ROOT` are set by the Basic V1 harness. The harness creates a disposable network-disabled Docker PostgreSQL database, no published port, temporary filesystem and no external connection credentials. External PGHOST/PGPORT/PGSERVICE redirection is rejected. Every synthetic record is deleted when its container exits. The optional concurrency flag is separate from the older `SCHOOL_S07_WEEKLY_SIGNED_QA` suite; do not enable both in one run because they independently apply the candidate DDL.

## Release implications and remaining work

This demonstrates **two-connection signed writer admission safety on the tested candidate**, including cross-cadence overlap. It is not proof against every legacy writer, direct noncanonical database writer, bulk reconciliation path, or every transaction isolation mode. No production migration or runtime activation is authorized. Forward-only source-pinned schema/SQL migration, legal-entity/tenant permission and historical-data preflight, source pin, parent invoice provenance, restore/rollback and live signed acceptance remain required; the Fee UI and HTTP contract also remain disabled. Termly billing needs a published academic-term authority instead of an invented calendar.
