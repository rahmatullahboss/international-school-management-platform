# S07 — Signed weekly invoice generation candidate

Base Main: `760182471cde8e3772bc7a4b9b4b4008942b2efa`. Isolated candidate only; not in the production migration manifest.

Extends the existing BASIC-15 `platform.basic_fee_demands` signed function with weekly schedule and explicit occurrence date. Retains the existing fee item, canonical assignment/account, receipt, student lock, authorization, invoice, independent posting and journal paths. Server derives amount, service range, period key and due date. Weekly semantic replay checks assignment/account, range and amount; overlapping legacy or advanced history requires review. Existing monthly/one-time writes check advanced history when present. No new runtime grant or public endpoint. Quarterly/annual/termly are not enabled.

## Evidence

`SCHOOL_S07_WEEKLY_SIGNED_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup`

First run failed due to a missing fixture session setting; corrected by resolving the synthetic student ID in the same connection. Second full isolated setup run exited 0 on PostgreSQL 18.6. Signed role tests assert weekly item/schedule, denied generation, forged amount denial, invalid occurrence denial, draft generation, same-key and new-key replay, AAL1 post denial, AAL2 independent post, cash-counter collectible balance, persisted range/due/amount/journal link and private helper ACL. Candidate and synthetic weekly writes are rolled back before subsequent legacy setup checks. No production database, API or Web change.

## Remaining

Before migration admission, add real concurrent same/overlapping occurrence tests, bidirectional overlap tests through signed writers, advanced cash collection/refund ledger parity, immutable parent invoice provenance and same-key stale/revoked history behavior, exact SQL source pin and double restore verification. Wire HTTP parser and fee management UI only with ordered schema release. The candidate is not a production-ready migration; do not apply it live. Full repository CI and live signed acceptance remain outstanding.
