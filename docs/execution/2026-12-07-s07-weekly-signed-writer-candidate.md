# S07 — Signed weekly invoice generation candidate

Base Main: `760182471cde8e3772bc7a4b9b4b4008942b2efa`. Isolated candidate only; not in the production migration manifest.

Extends the existing BASIC-15 `platform.basic_fee_demands` signed function with weekly schedule and explicit occurrence date. Retains the existing fee item, canonical assignment/account, receipt, student lock, authorization, invoice, independent posting and journal paths. Server derives amount, service range, period key and due date. Weekly semantic replay checks assignment/account, range and amount; overlapping legacy or advanced history requires review. Existing monthly/one-time writes check advanced history when present. No new runtime grant or public endpoint. Quarterly/annual/termly are not enabled.

## Evidence

`SCHOOL_S07_WEEKLY_SIGNED_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup`

First run failed due to a missing fixture session setting; corrected by resolving the synthetic student ID in the same connection. Second full isolated setup run exited 0 on PostgreSQL 18.6. Signed role tests assert weekly item/schedule, denied generation, forged amount denial, invalid occurrence denial, draft generation, same-key and new-key replay, AAL1 post denial, AAL2 independent post, cash-counter collectible balance, persisted range/due/amount/journal link and private helper ACL. Candidate and synthetic weekly writes are rolled back before subsequent legacy setup checks. No production database, API or Web change.

## Additional financial regression

Integrated latest Main `169de66a163ebc947db8cbd3c086149bfe569be0` without conflicts. Re-ran the full isolated PG18.6 BASIC setup with signed weekly candidate enabled: exit 0. Injected conflicting synthetic schedules to verify weekly-to-existing-monthly and monthly-to-existing-weekly generation both return `basic-fee-range-review`. Collected 6,000 minor units against the 15,000-minor-unit weekly invoice, verified exact payment replay, denied premature cash reversal, independently approved and settled reversal, verified settlement replay and restored balance of 15,000. Verified net ledger changes against the pre-test baseline: cash 0, receivable +15,000, income credit +15,000; exactly one weekly invoice. All fixture writes and candidate DDL rolled back before the remaining legacy setup tests. This run does not prove two-connection overlap concurrency.

## Quarterly and annual extension (2026-12-08)

Base Main `81edc2b99e3b7a0710419d70292ee0688830863b`. Extended the same candidate writer and canonical frequency constraint; kept existing frequency values and existing monthly/one-time behavior. Quarterly and annually use the previously verified anchored occurrence function, immutable range, per-student lock and existing independent posting path. Termly remains rejected until an authoritative published academic term contract exists. The file and QA switch retain their original names for continuity.

Ran `SCHOOL_S07_WEEKLY_SIGNED_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup` against isolated PostgreSQL 18.6: exit 0. Both added frequencies passed item/schedule setup, future and mixed-period rejection, generation, new-key semantic dedupe, AAL2 posting, cash-counter balance and persisted period/range/due/journal checks. Three recurring invoices total 55,000 minor units; after weekly collection/reversal, net cash 0, receivable debit 55,000 and income credit 55,000. Legacy BASIC setup regression passed. Candidate DDL and all new financial fixtures were rolled back. No production migration, API/UI activation, or real two-connection advanced invoice test.

## Remaining

Before migration admission, add real concurrent same/overlapping occurrence tests, immutable parent invoice provenance and same-key stale/revoked history behavior, exact SQL source pin and double restore verification. Wire HTTP parser and fee management UI only with ordered schema release. The candidate is not a production-ready migration; do not apply it live. Full repository CI and live signed acceptance remain outstanding.
