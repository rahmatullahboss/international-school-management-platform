# School Management: PostgreSQL portability and Supabase migration

Date: 2026-12-03. Source reviewed Main: `fac38ed990ff8551b7e0555c122a30136277c9b2`.

## Architecture and status

- Source: Neon `international-school-management-platform`, main branch, PostgreSQL 17.12. Source was not modified or deleted.
- Destination: Supabase Primary nfluOrg, dedicated `school-management`, project ref `fzwvenbipiaqgexkpuhb`, Singapore, PostgreSQL 17.12. No Supabase Auth, SDK, Data API, Edge Functions, or Storage dependency is added to the school application.
- Future production transport: Cloudflare Workers -> separate Hyperdrive configurations for application runtime and projection worker -> direct PostgreSQL 5432 with hostname and CA verification (`verify-full`); caching disabled. Standard `pg` driver (8.23.1), request-scoped sockets. Existing query and transaction interfaces are retained; provider-neutral aliases are provided.
- Production remains on its previous Neon deployment. No production deployment or connection replacement was performed.

## Verified destination migration

The original 338 application tables were counted individually on Neon. Only 64 migration ledger rows and 8 IAM permission rows existed; there were no real school tenants, students or finance transactions. This made a canonical ordered replay plus exact metadata reconciliation appropriate rather than transferring an unnecessary bulk data dump.

1. Applied the 40 canonical base migrations and 24 existing post-integration/production migrations, in the source-compatible order, from the reviewed Main. All 64 source migration IDs, descriptions, streams, original timestamps (microseconds), and applied-by fields were reconciled exactly. All eight original IAM permission records matched exactly.
2. Pre-forward application catalog parity: 338 tables; combined table/view/sequence fingerprint (348 objects) matched; 3,509 columns, 1,927 constraints, 312 policies, 644 indexes, and 95 triggers matched. 308 RLS-enabled tables matched. 83/84 function definitions matched byte-for-byte; the remaining projection credential readiness definition used the same substantive checks with different formatting.
3. Applied the 36 additional reviewed Main migrations, including mobile, operator route reads and BASIC-01 through BASIC-24. Final target: 100 canonical migration ledger entries, 24 Basic migrations, 367 application tables, 49 permission records and zero tenants.
4. Supabase stores pgcrypto in extensions. Added the narrowly scoped invoker-only public.digest(bytea,text) compatibility function calling extensions.digest, with PUBLIC/anon/authenticated/service_role execution revoked. Verified equal SHA-256 result and denied anonymous/authenticated execution. No canonical migration files rewritten. Revoked inherited PUBLIC SELECT on two extension statistics views while retaining dashboard_user access, to satisfy the existing function-only runtime credential boundaries.
5. Recreated restricted application and projection role chains. Both dedicated login roles were checked: no superuser, create-role, create-db, replication, or RLS bypass privilege; one intended app-role membership; zero direct application or other non-system table privileges. The recovery login remains NOLOGIN. The two new connection logins were temporarily provisioned with server-generated random credentials, then disabled and passwords cleared when Hyperdrive admission failed; the temporary encrypted envelope table and ephemeral GPG private key were removed. Rotate fresh passwords and enable only during the next authorized connection attempt.
6. Supabase advisors returned three notices (one INFO and two WARN: RLS enabled without policy, mutable function search path, extension in public). Review these against canonical permission contracts before production admission. Do not loosen RLS or expose app schemas.

## Connection and cutover blocker

Cloudflare CA uploaded: `school-management-supabase-root-2021`, ID `ec76c224-a8e1-44a7-8307-309f6fdae244`. Official public root SHA-256 fingerprint `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`. Verified CA list and validity.

Hyperdrive creation with `verify-full` and this CA returned Cloudflare code 2000: **Forbidden: mTLS certificate validation failed: SSL Read permission is required**. The authorized Account API Token is missing the required permission. The account has only a default Wrangler auth profile. No Hyperdrive configuration for this school project exists; confirmed via list. Do not fall back to require, verify-ca, or an unrelated existing project. A local direct IPv6 probe was unreachable; a regional session-pooler diagnostic returned XX000. Live credential checks through the actual intended Hyperdrive transport are not yet verified.

### Resume procedure

1. Account owner grants the existing authorized Cloudflare deployment credential SSL Read permission, or supplies an authorized replacement through the server's existing secure credential mechanism. Never paste secrets into chat or source.
2. Reuse the uploaded CA. Generate a fresh ephemeral handoff key (see `scripts/provision-school-hyperdrive-handoff.mjs`); rotate the two NOLOGIN principals' passwords in Supabase, grant LOGIN only for the intended test/cutover, encrypt credentials to that key. Use independent runtime/projection passwords. Never log decrypted values; remove ephemeral encrypted staging material and key after provisioning. Do not recreate existing roles or reuse other project Hyperdrive configs.
3. Create `school-management-supabase-runtime` and `school-management-supabase-projection` with origin `db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres`, verify-full, uploaded CA, caching disabled and initial connection limit 5 each. Confirm origins, TLS settings and distinct IDs.
4. Bind exact IDs to the Worker as `DATABASE_HYPERDRIVE` and `PROJECTION_HYPERDRIVE`, set `DATABASE_TRANSPORT=hyperdrive`. This mode fails closed for missing/invalid bindings and never falls back to stale Neon secrets. Keep old production deployment/credentials for rollback. Direct mode remains for isolated local verification, not a production fallback.
5. Verify actual runtime and projection readiness against the target with their separate restricted credentials. Verify no direct app table privileges, role memberships, target migration ledger, backup/restore/rollback, signed HTTP and cross-tenant denials. Before cutover recheck Neon source for any intervening real writes or new migrations and reconcile; no new business data was present during this migration. Do not delete the old database.
6. Re-run exact-candidate Local CI, freeze and merge only after engineering gates pass. Deploy through the reviewed release path; verify live database-credential readiness and projection readiness, and authenticated acceptance with a real configured OIDC provider before school activation. OIDC was already incomplete on the existing production environment and is a separate prerequisite.
7. Future owner VPS PostgreSQL migration: use a reviewed PostgreSQL backup/restore, extension and ACL parity, verified TLS CA/hostname and Hyperdrive origin update; no vendor SDK migration needed.

## Local engineering evidence

- Standard pg transport tests 9/9 PASS; typecheck PASS; full lint PASS; full Vitest regression 1508 PASS and 1 skipped, function coverage 86.31%, statements 83.71%, branches 75.60%, lines 87.38%. License and SBOM/NOTICE generation PASS (412 packages); dependency audit 0. API Worker build dry run PASS with the final explicit nodejs_compat_v2 setting. No GitHub-hosted CI.
- This evidence is branch-level diagnostic evidence, not a full exact-commit local admission receipt, not a live Hyperdrive test, and not a production activation receipt. The historical Neon-specific execution-board records and manual gate scripts describe prior baseline evidence and are not new runtime dependencies.
