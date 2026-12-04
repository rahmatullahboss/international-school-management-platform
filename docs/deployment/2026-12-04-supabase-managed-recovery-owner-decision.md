# Owner decision — Supabase-managed recovery instead of an additional manual backup

**Date:** 2026-12-04  
**Project:** International School Management Platform, production Supabase `school-management` (`fzwvenbipiaqgexkpuhb`)  
**Decision type:** Owner preference / release planning; **NOT** a verified backup or approval to migrate/deploy.

## Owner's direction

> "backup lagbe na eta supabes e ache sekhane time travel ache eta doc e sabe rakho"

**Recorded interpretation:** The owner does **not** want an additional manual `pg_dump`, private-R2 backup, or separate backup-host setup as a default prerequisite. The owner wants recovery to rely on Supabase's managed **Time Travel / Point-in-Time Recovery (PITR)** instead. Retain the existing backup tooling as an optional fallback; do not start new manual backup work merely because older runbooks recommend it.

## Verified facts versus assumption

- Official Supabase documentation (checked 2026-12-04): included daily backups are for **Pro, Team and Enterprise** projects; PITR is a **separately enabled paid add-on** on those plans. Free projects are recommended to export their own backups. A project being hosted on Supabase does **not**, by itself, prove that Time Travel/PITR is enabled.
- **Directly verified 2026-12-04:** The project belongs to Supabase organization `dyjhtrbiimxtfqspposp`; the connected Supabase organization API returns `plan=free`, `tier=tier_free`. Under the current official eligibility rules, this plan **does not include or qualify for PITR without a plan change**. The available project/SQL tools also expose no active PITR recovery window. Therefore **PITR=NOT_AVAILABLE_UNDER_CURRENT_VERIFIED_PLAN**; do not mark it active or usable based only on the owner's expectation.
- Last read-only check: `platform.schema_migration` held **105** entries; AUTH-14–18 **0/5** applied. No production recovery or migration was performed.
- Supabase-managed database PITR does not restore external object contents or necessarily restore external Cloudflare Worker settings. Account for these separately if used.

Source: [Supabase — Database Backups / PITR](https://supabase.com/docs/guides/platform/backups).

## Release decision and evidence expected

1. **No additional manual-backup job is requested.** Do not treat the existing `scripts/school-production-backup.mjs` / R2 operator runbook as a mandatory owner workflow while this direction stands.
2. Before replacing the repository's existing `backupRestoreRollback` admission gate with **managed PITR evidence**, an authorized owner/operator must verify directly in the project dashboard under **Database → Backups → Point in Time** that the correct project has an active recoverable range. Record only the project ref, plan/entitlement, earliest/latest restore points, access control and reviewed provider evidence reference — **no secrets, no customer data and no actual restore** during this read-only check.
3. Security/owner release reviewers must approve the **managed-recovery path and rollback procedure** against the exact migration/release candidate, including expected downtime, data-loss window, and any Supabase Storage/Cloudflare dependencies. An actual rehearsal or an equivalent independently reviewed recovery proof is still needed before classifying the current release gate PASS.
4. If PITR is **not active or not available**, the owner's no-manual-backup preference remains documented, but it is **not equivalent to verified recoverability**. Record the remaining risk explicitly and obtain a separately reviewed change to the required release policy if accepting this risk. Do not infer approval or set `productionAuthorized=true` from this owner message alone.
5. AUTH-14–18, authenticated Owner/Staff acceptance and live Worker deployment remain **not completed**. The committed `config/production/activation-evidence.template.json` must keep all pending verification statuses unchanged until genuine evidence exists.

## Status

**OWNER PREFERENCE RECORDED — CURRENT SUPABASE PLAN IS FREE; PITR NOT AVAILABLE UNDER DOCUMENTED ELIGIBILITY — PRODUCTION ADMISSION NOT VERIFIED.** The goal is to avoid unnecessary duplicate manual backups when a real Supabase-managed recovery capability is already provisioned, without mistaking a desired feature for an active one.

Tracking: [Production recovery gate #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
