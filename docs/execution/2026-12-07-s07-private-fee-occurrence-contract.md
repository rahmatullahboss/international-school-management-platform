# S07 — Private recurring fee occurrence contract (candidate)

Base Main: `457f7cc751f509ea508348a52e20cc0286e1c038`.
Status: isolated PostgreSQL candidate only, no migration manifest or runtime grant.

## Source review and implementation

The effective signed fee writer is replaced in BASIC-15 student lifecycle, not just the original BASIC-03. It currently uses monthly service keys and once-per-academic-year keys, locks each student, validates active enrollment, rejects legacy unclassified invoices, and uses the same finance posting path for draft approval. Keep these behaviors unchanged.

The private invoker-only `billing.basic_fee_occurrence_candidate` calculates one explicitly selected weekly, quarterly or annual occurrence from authoritative schedule dates, campus today and optional opening cutover. It returns an anchored period key, inclusive service range, contractual due date and operational invoice due date (not before issue date). It refuses off-anchor, future, cutover, invalid date, or unsupported frequency requests; original month-end/leap-day anchors never drift. No tables, invoices, receipts, ledger or permissions are changed; PUBLIC execution is revoked.

The stable occurrence key excludes schedule and section IDs. Future signed generation must namespace it with canonical tenant/legal entity/person/fee item identity under the existing student lock. A matching key alone is **not sufficient** to prevent double billing across a changed anchor/cadence: use persisted immutable service ranges and reject overlapping or ambiguous old monthly/one-time/unclassified lines before inserting. Explicitly reconcile any changed schedule; never reinterpret historical invoices. The existing canonical frequency constraint does not yet include quarterly. Termly requires authoritative published academic year/term identity and an explicit calendar rule; this candidate deliberately rejects it.

## Verification

Run `bash tests/integration/verify-s07-fee-occurrence-local.sh`. Actual PostgreSQL 18.6 in a disposable network-disabled Docker instance: 5 positive cases, 14 rejected inputs and 2 privilege assertions PASS. No external database credentials, production writes, live deployment or full regression. The source is intentionally under verification, not the migration manifest.

## Next signed integration

1. Add forward-only reviewed schema for immutable service-range provenance, quarterly frequency and an overlap strategy under canonical per-student locks; check legacy collisions and historical consistency.
2. Extend the existing signed writer and exact HTTP input contract with an explicit occurrence date; keep original month and opening balance commands unchanged. Use server-derived dates and tenant/campus-scoped existing schedule/roster and account authorization. No client-authored amount, period key, or due date.
3. Reuse current fee-assignment, draft approval, invoice numbering, accounting period, journal posting, refund and receipt paths. Add real signed PG18 integration, role/tenant denial, same/new idempotency key and cross-cadence overlap, fiscal-period and rollback tests.
4. Add actual fee management UI with selected schedule occurrence and clear preview/readback. Only activate after ordered release validation. 
