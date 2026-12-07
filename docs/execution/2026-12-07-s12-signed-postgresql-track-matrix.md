# S12 — Eight-institution-track signed PostgreSQL 18 acceptance

**Date:** 2026-12-07. **Baseline Main:** `b707ecb435ec14d67a78f81fb00804884e8156db`. **Scope:** isolated security and integration QA, **not** Production release or a new school feature.

## New real database test

`tests/integration/verify-s12-school-tracks-postgresql.sql` runs after the existing canonical Basic V1 school fixture using the **existing SECURITY DEFINER** `platform.basic_school_setup` command under the restricted `app_production_runtime` role. There are no new SQL migrations, grants, REST writers, permissions, accounts, tenant IDs or API endpoints.

One synthetic, single-campus school receives eight **distinct** published curricula: General, Noorani, Alia, Hifz, KG, Qawmi, English and Vocational. Through the real signed school setup command, each receives a dedicated Program/Grade identity, Course and published Section in a valid existing academic year and term. Every Course intentionally shares the name `Common Study`, but is bound to a **different curriculum** with a tenant-unique canonical course code.

The test verifies:

- Actual published Master readback grows by **8 curricula, 8 programs, 8 courses and 8 sections**, without replacing the original General curriculum/section identities.
- Grade identities come from the **authoritative signed list response**, not invented client IDs.
- The same signed idempotency key replays the original curriculum/section result; changed payload on that key conflicts.
- Invalid **cross-curriculum program/course pairing** and an unknown/foreign course identity fail with `scope-not-found`, leaving the section count unchanged.
- AAL1 Administrator and Teacher cannot write; a campus-scoped account cannot create a new tenant-wide curriculum for a multi-campus tenant.
- Catalog readback confirms exactly eight new objects of each kind under the test tenant only, eight canonical grade/program placement links, **zero implicit teacher assignments**, precisely **32 accepted command receipts** (8 × 4), no receipt for rejected cross-track writes, and no direct academic table access for the restricted runtime role.
- The test never posts billing, promotes students or applies new teaching/attendance policy. **S12 is not complete**: school-specific authenticated business workflows across all eight tracks are not yet tested against a real Production school.

## Isolated command (never run against Production)

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S12_PG_CANDIDATE=1 RAYON_NUM_THREADS=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

This reuses the repo's disposable, `--network none` PostgreSQL 18 container; no published port or persistent data volume. Test automatically cleans the container.

Combined S05+S06 signed HTTP regression followed by the same S12 SQL validation:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_BASIC_V1_HTTP=1 \
  SCHOOL_S06_CANDIDATE=1 SCHOOL_S06_AMENDMENT_CANDIDATE=1 \
  SCHOOL_S12_PG_CANDIDATE=1 RAYON_NUM_THREADS=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

A first combined run revealed a **test assumption**, not a runtime regression: the S06 Calendar tests can create a newer academic year without a term. Rather than taking `years[0]`, S12 now finds an **actual published year/term pair**. The revised combined fixture PASSED: S06-01/02 PG18 security tests; signed HTTP Chromium **4/4** (including calendar publication/amendment); S12 signed multi-track PostgreSQL + catalog tests; and runtime login/privilege drift verification.

## Source-tree QA

| Check | Result |
| --- | --- |
| Initial S12 PG18-only setup | **PASS** |
| Corrected S05+S06-01+S06-02+S12 PG18 combined scenario | **PASS** |
| Existing S12 in-memory matrix | **12/12 PASS** |
| Whole repository Vitest | **1,926 PASS, 0 FAIL, 1 pre-existing external Neon skip** |
| TypeScript | PASS |
| Architectural boundaries/reachability | PASS (85 reachable Web runtime source files) |
| Web build | PASS |
| Built Chromium Management browser | **7/7 PASS** |
| Chromium Print | **8/8 PASS** |

## Constraints and remaining work

S12 still lacks a real multi-tenant, authenticated Owner/Teacher/Cashier/Guardian complete flow per institution type and school-specific admissions, finance, attendance, exam and reporting acceptance. The real PostgreSQL check uses a **synthetic tenant**, not a real school. Further multi-tenant negative QA, live browser MFA/AAL2, version-pinned cold restores and protected Owner acceptance remain required before general release.

The source-level S06-01/S06-02 migrations also remain subject to their own independent source/migration/catalog/recovery admission. Passing this combined QA does **not** authorize migrating or deploying those features to Production.

**No Production database, deployment, access policy, accounts or customer records changed during this task.**
