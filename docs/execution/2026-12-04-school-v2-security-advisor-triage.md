# School Management V2 — Independent technical Security audit (not a human signoff)

**Date:** 2026-12-04. **Source baseline:** `37d7ee4ce7ba3b1486a8aa463ac76c668d5f3de9`. **Project:** Supabase `fzwvenbipiaqgexkpuhb`, PostgreSQL 17.12.

Scope extends the existing isolated 21/21 signed restricted-persona Management API denial, Native Password/JWT regression and 35/35 local CI with a **live, SELECT-only catalog inspection** of the outstanding Supabase advisor findings. This technical analysis is not a named independent Security authorization, cannot establish real Owner/Staff UAT and cannot authorize Production migrations or Worker deploy.

## Exact read-only evidence

`infra/database/verification/school-v2-supabase-advisor-security-screen.sql` was executed against the live database. No production writes or account changes.

| Screen | Actual observed result | Interpretation |
| --- | --- | --- |
| Expected roles | `anon`, `authenticated`, `app_production_runtime` present | Tests use actual named roles rather than silently treating role absence as proof |
| Attendance device RLS | `attendance.basic_device`, `attendance.basic_device_enrollment`, `attendance.basic_device_punch`: **3/3 RLS ON and FORCE RLS ON**, **0 RLS policies** | With no RLS policies, normal requests default-deny; also validate direct grants |
| Attendance device access | **0/3** with direct SELECT/INSERT/UPDATE/DELETE for any of those three roles | Supports classification of Supabase `rls_enabled_no_policy` INFO as restricted-by-default for current roles. Indirect function access is screened separately below |
| Privileged device functions | Exactly **2** functions statically mentioning `attendance.basic_device`: `attendance.basic_device_identity` and `attendance.basic_device_ingest`. Both are `SECURITY DEFINER` with a fixed `search_path` and **0** direct EXECUTE grants to `anon`, `authenticated`, or `app_production_runtime` | Helps rule out direct caller abuse through these functions. This is a static source-text/ACL screen and cannot prove every dynamic SQL, nested function, owner or other-role path safe |
| Function `search_path` | **0** unpinned `SECURITY DEFINER` functions across user/extension schemas | Supabase advisor reported **39** mutable-search-path function warnings. This result narrows privileged definer escalation concerns but does **not** erase ordinary invoker hardening advisories |
| Public namespace | No CREATE granted to anon, authenticated, application runtime or implicit PUBLIC | Mitigates public-schema object-injection risks through these roles |
| Public extension | `citext` installed in `public`; other inspected extensions outside public | Supabase extension-public-location warning requires DBA review. Do **not** move extension during a release admission; assess dependencies and migration/rollback impact |
| Screen disposition | **6/6 catalog checks PASS**, `CATALOG_SCREEN_PASS_INDEPENDENT_SECURITY_APPROVAL_PENDING`; `production_authorized=false` | Technical source/database security corroboration only, not external signoff |

Official advisor explanations: [RLS enabled without policy](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) and [Function search path mutable](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable). Advisor notices can describe hardening opportunities without proving a public exploit. Findings were additionally checked against real PostgreSQL catalog ACL/RLS/privileged-function metadata, not dismissed solely on their titles.

## Reproducible verification

Execute the SQL as a **read-only query** against the correct authorized project; its result is an aggregate, with no student or staff records:

```sql
-- Exact source: infra/database/verification/school-v2-supabase-advisor-security-screen.sql
-- Return only status, aggregate counts, and production_authorized=false.
```

Unit structural guard: `npx vitest run tests/school-v2-supabase-advisor-screen.test.ts`.

Previously verified (reused, not credited as new Production UAT): fully isolated signed JWT Teacher/Guardian/Student negative management endpoint cases **21/21 HTTP 403 PASS** and anonymous 401; Management UI desktop/mobile **4/4 PASS**; Native Login/Management production-target Worker dry-run. These are isolated rehearsals, not authenticated remote school Owner/Staff sessions.

## Unresolved release evidence

- The current V2 activation template has **13 pending external gates**, two distinct Owner/Security authorizations, `productionAuthorized=false`. Owner explicitly selected Native Password/JWT and management-first scope and accepted possible unrecoverable data loss **without mandatory backup**. Only the owner-evidenced `backupRestoreRollback` gate may be waived; do not invent a successful restore.
- Actual remote browser context is unavailable to this chat session (the Browser connector requires the originating browser and authorized extension); the connected Desktop Commander machines were all offline. Therefore actual Owner mailbox/password session, Staff invitation/login, MFA/AAL2, JWT expiry/revocation, denied portal and cross-tenant **live** UAT cannot be established here. Do not make up session cookies or identities.
- The production project still had **105 migration receipts** and AUTH-14–18 **0/5** when inspected; schema preflight previously **20/20 PASS**. No live migration, Cron activation or API/Web deployment occurred in this audit.
- Security reviewer should assess dynamic/nested privileged paths and any roles beyond the tested three, the `citext` location and all remaining advisor details; independently witness real least-privilege sessions, examine runtime/incident/monitoring evidence and issue a genuine exact-SHA authorization. The engineering reviewer/assistant cannot impersonate that separate authorized signatory.

**Disposition:** catalog screen PASS; independent Security approval **PENDING**; Management Owner/Staff authenticated UAT **PENDING**; Production migration/deployment **NOT AUTHORIZED**.
