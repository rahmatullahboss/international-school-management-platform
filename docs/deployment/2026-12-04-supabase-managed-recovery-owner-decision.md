# Owner decision — no manual backup and acceptance of unrecoverable-release risk

**Date:** 2026-12-04  
**Project:** International School Management Platform, production Supabase `school-management` (`fzwvenbipiaqgexkpuhb`)  
**Decision type:** Explicit owner consent to **potential permanent database data loss** from proceeding without an available backup/recovery point. This is **not** independent security authorization, a recovery-gate PASS, or authorization to bypass other release checks.

## Owner's direction

> "backup lagbe na eta supabes e ache sekhane time travel ache eta doc e sabe rakho"

**Recorded interpretation:** The owner does **not** want an additional manual `pg_dump`, private-R2 backup, or separate backup-host setup as a default prerequisite. The owner wants recovery to rely on Supabase's managed **Time Travel / Point-in-Time Recovery (PITR)** instead. Retain the existing backup tooling as an optional fallback; do not start new manual backup work merely because older runbooks recommend it.

## Subsequent explicit owner risk acceptance

After being told that the current Supabase Free project has **no confirmed manual backup or PITR recovery** and asked whether to authorize migration while accepting possible **permanent data loss**, the owner replied **"ha mene nebo"** (2026-12-04). This is explicit acceptance of the data-loss risk specifically for the pending School AUTH-14–18 production release. The owner does not request a manual backup, plan upgrade, or a claim that lost data can be recovered.

**Scope:** Owner accepts possible irreversible loss of existing School data if a migration fails. Do not add backup as a mandatory new owner task solely to repeat a declined request. **Not covered by this risk acceptance:** tenant cross-access, privilege escalation, failed schema preflights, missing owner/staff authenticated browser checks, unreviewed deployment changes, missing independent security authorization, or fictitious recovery evidence.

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
4. PITR is **not available on the verified Free plan**. The owner has **explicitly accepted the possibility of permanent data loss without backup/PITR**. This acceptance is evidence of the owner's risk preference, **not** evidence of successful recovery and not a substitute for the separately reviewed release-policy exception and independent security authorization. The production activation validator still requires verified recovery-related gates and distinct owner/security approvals; a policy change or approved exception is required before that contract can admit a release without recovery. Never silently change a `pending-external` or failed recovery gate to `verified`.
5. AUTH-14–18, authenticated Owner/Staff acceptance and live Worker deployment remain **not completed**. The committed `config/production/activation-evidence.template.json` must keep all pending verification statuses unchanged until genuine evidence exists.

## Status

**OWNER ACCEPTS POTENTIAL PERMANENT DATA LOSS WITHOUT BACKUP/PITR — CURRENT PLAN FREE — INDEPENDENT SECURITY / RELEASE-POLICY APPROVAL PENDING — PRODUCTION ADMISSION NOT VERIFIED.** No production migration or deploy has been performed as a result of this acknowledgment.

Tracking: [Production recovery gate #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
