# School AUTH-14–18 — live read-only schema and security preflight

**Date:** 2026-12-04 (UTC)  
**Main at examination:** `4c7a59fea789838608bb60506d7689dcb7567b06`  
**Project:** `school-management`, Supabase `fzwvenbipiaqgexkpuhb`, PostgreSQL **17.12**, organization **Free**  
**Execution:** Live database **SELECT-only** via the connected official Supabase project tool. No DDL, transaction changes, user creation, schema migration or Worker deployment.

## Reproducible source of truth

Run the checked-in read-only SQL **only** against the explicitly selected School project:

`infra/database/verification/school-auth14-18-production-preflight.sql`

Result returned by the actual Supabase database query:

| Result | Value |
| --- | --- |
| Assessment | `school-auth14-18-readonly-preflight-v1` |
| Recorded application migrations | **105** |
| AUTH-14 through AUTH-18 applied | **0/5** |
| Prerequisite checks | **20/20 PASS** |
| Failed checks | **none** |
| Status | `SCHEMA_PREFLIGHT_PASS_RELEASE_NOT_AUTHORIZED` |
| `production_authorized` | **false** |

The 20 checks cover PostgreSQL version; pre-existing IAM role, permission, membership, identity and session objects; Staff/Setup/Workspace/Permission procedures; existing command-type constraint; absence of direct `anon`/`authenticated` read/execute grants on the relevant protected records and procedure; and fixed `search_path` on the privileged staff/setup functions. The source table contains existing data (one account, one membership and one campus at the read-only check). Do not seed test data in production.

**Important:** This proves that the prerequisite objects exist and selected privilege invariants hold. It is **not** a dry-run of AUTH-14–18 DDL against a clone, and it is not a substitute for a rollback/recovery receipt or all release gates.

## Separate Supabase Security Advisor findings

The live security advisor on the same date reported **three INFO** `rls_enabled_no_policy` findings for private `attendance.basic_device*` tables, and **39 WARN** `function_search_path_mutable` findings across multiple legacy schemas. Selected AUTH-related privileged functions had fixed explicit search paths and were not directly exposed to `anon` or `authenticated` as checked above. These observations require review against the canonical private-schema/grant model; they **must not** be auto-corrected through unreviewed Production DDL.

Official advisor guidance: [RLS enabled without a policy](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) and [Mutable function search path](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable).

## Owner risk acceptance and still-required release admission

The owner explicitly accepted **possible permanent data loss** from running these migrations without manual backup or PITR; this was already documented in `docs/deployment/2026-12-04-supabase-managed-recovery-owner-decision.md` and merged to Main in PR #234. The organization plan was independently verified as Supabase Free. The owner does **not** want additional manual backup work.

**Not authorized solely by that acceptance:** granting elevated access, bypassing tenant isolation, disabling RLS, recording fictitious recovery evidence, modifying the production activation validator without independent review, inventing an owner/staff login acceptance, or deploying code without the existing policy's security authorization.

Before a live migration the exact candidate still requires an independently reviewed release-policy/risk exception in the existing activation contract; successful final exact-source tests; migration ordering/admission with a viable fail-closed mechanism; and distinct security review. After migration, enforce ledger, new session/role permission security checks, verified Owner/Staff browser acceptance and coordinated Worker deployment. These remain **OPEN**.

**Post-apply verifier added:** See [AUTH-14–18 read-only postflight](2026-12-04-school-auth14-18-postflight.md) for exact receipt/privilege checks, tested on isolated PG18 after all five migrations and on live PG17.12 prior to apply. It never claims Production authorization.

**Conclusion:** Engineering source prerequisites PASS; **production admission NOT VERIFIED** and live AUTH-14–18 **NOT APPLIED**. Track in [issue #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
