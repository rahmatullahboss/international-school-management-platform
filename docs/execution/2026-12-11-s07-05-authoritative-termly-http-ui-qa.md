# S07-05 — published academic-term fee cadence (source-pinned, QA-only)

**Date:** 2026-12-11. **Release disposition:** QA verified; **Production HOLD**.

## Implementation

S07-05 extends the existing S07-01→04 QA proposal with a canonical, published academic-term billing schedule. It uses the **actual** `academics.academic_term.term_id` and its `starts_on/ends_on` dates, connected to `academics.class_section`, a published `academics.academic_year` and the matching campus's published `academics.instructional_calendar`. This is **not** a quarterly approximation or a fixed three-month schedule.

- `tests/integration/verify-s07-termly-source.py` produces and verifies `infra/database/verification/s07-authoritative-termly-candidate.sql` deterministically from pinned S07-04 and S07-01 source bytes. It rejects any Production migration manifest registration.
- The candidate extends the strict service-range constraint only for `term:<UUID>`; existing Weekly/Quarterly/Annual date-based rules and Monthly/One-time behavior remain unchanged.
- Its private `billing.s07_term_occurrence` selects the term's actual published service boundaries under a PostgreSQL row lock. Exact tenant, campus, academic year, term ID, start date, period end, opening cutover and publication checks are mandatory.
- The canonical signed financial writer still uses the S07-03 tenant-wide advisory release lock, checks effective authorization before every advanced mutation/idempotency replay, and allows Termly only when its canonical academic-term provenance validates.
- The source-validation trigger checks the exact term service dates and ID; separate triggers deny edits/deletion of already-billed terms and changes to billed class-section/term assignments.
- Signed `list` returns campus-scoped published `terms` and `termlyEnabled` only with the S07-05 candidate installed. Signed `fee-release-status` provides the S07-05 capability flag. The HTTP route requires the signed `termlyEnabled=true` capability **and** tenant release approval for Termly schedules.
- React Fee Demands lets users select an actual published term. It obtains dates from signed server data; the FormData cannot override those dates. Termly generation displays the authoritative date as read-only. If S07-05 capability/terms/approval is missing, the option stays disabled. The legacy opening-balance flow remains Monthly/One-time only.

## Verified isolated QA evidence

Both full harness commands exited **0**:

```bash
SCHOOL_S07_TERMLY_QA=1 SCHOOL_BASIC_V1_HTTP=1 SCHOOL_S07_HTTP_ACTIVATION_QA=1 \
  SCHOOL_S07_ATOMIC_GATE_QA=1 SCHOOL_S07_TENANT_RELEASE_QA=1 \
  SCHOOL_S07_RELEASE_SHAPE_QA=1 SCHOOL_S07_RECOVERY_QA=1 \
  SCHOOL_BASIC_V1_RECOVERY=1 GOMAXPROCS=2 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_TERMLY_QA=1 \
  SCHOOL_BASIC_V1_HTTP=1 SCHOOL_S07_HTTP_ACTIVATION_QA=1 \
  SCHOOL_S07_ATOMIC_GATE_QA=1 SCHOOL_S07_TENANT_RELEASE_QA=1 \
  SCHOOL_S07_RELEASE_SHAPE_QA=1 SCHOOL_S07_RECOVERY_QA=1 \
  SCHOOL_BASIC_V1_RECOVERY=1 GOMAXPROCS=2 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

| Gate | PostgreSQL 17 | PostgreSQL 18 |
| --- | --- | --- |
| Source pin, proposed S07-01→05 schema, private privileges | PASS | PASS |
| Term-level wrong start/short end, posted invoice amount and service-period provenance | PASS | PASS |
| Term idempotent replay, independent AAL2 posting, partially paid invoice, collection | PASS | PASS |
| Signed Termly refund request → separate AAL2 approval → settlement; unpaid due restored | PASS | PASS |
| Refund allocation and payment reversal journal readback; billed Termly invoice provenance unchanged | PASS | PASS |
| Published term and billed section mutation denied; release revocation | PASS | PASS |
| Two-connection tenant approval/revocation and signed writer lock | PASS | PASS |
| Two independent cold restores with all-table, role, ACL, RLS fingerprints | PASS | PASS |
| Actual signed Finance/Admin/Cashier Chromium browser HTTP | **5 PASS, 1 SKIP** | **5 PASS, 1 SKIP** |

The browser acceptance is scoped to an entirely synthetic tenant and manually published **synthetic** academic calendar, with no Production records. It verifies a term's exact signed dates, posting, partial collection, idempotency, denied unaligned term dates (HTTP 409), revoked replay and preserved invoice/journal counts. The additional Termly refund acceptance confirms Finance cannot self-approve (HTTP 403), separate Admin approves, Finance settles the refund, a synthetic 3000-minor-unit cash collection returns the invoice balance from 14500 to 17500 minor units, the payment status changes to reversed, and two distinct reversal journals preserve the immutable `term:<UUID>` invoice line. Both PostgreSQL 17/18 full setup runs independently exited 0 with two cold restores after this enhancement. React focused API/UI tests also cover missing approval, disabled controls, unsigned terms and signed Termly form dates.

## What this does **not** authorize

All S07-01→05 migration candidates are deliberately **outside the Production manifest**. This proposal does not provide verifiable human identity-bound two-person release approvals: S07-02 contains operator/reviewer *strings*, not independently authenticated AAL2 release signatures. It also does not prove Production DB exact-runtime TLS identity, independent source-target recovery certification, on-target historical admission recheck, real-tenant refund/cancellation reconciliation and an authorized deployment/UAT sign-off.

**No live School PostgreSQL migration, application deployment or financial write performed.**
