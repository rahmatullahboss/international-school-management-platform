# Owner decision — Supabase-managed recovery instead of an additional manual backup

**Date:** 2026-12-04  
**Project:** International School Management Platform, production Supabase `school-management` (`fzwvenbipiaqgexkpuhb`)  
**Decision type:** Owner-authorized change to the backup prerequisite; **NOT** proof that recovery is available, nor approval to migrate/deploy.

## Owner's direction

> "backup lagbe na eta supabes e ache sekhane time travel ache eta doc e sabe rakho"

**Updated owner direction:** A separate manual backup is **not mandatory** for this release. The owner has asked to change that rule, not to provision a backup host. Supabase PITR is a possible recovery path only if independently verified; it is **not** required to claim the owner requested no backup. If no recoverable copy exists, an explicit owner-signed **no-backup/data-loss-risk waiver** may satisfy only the backup gate. This does not assert that the data can be restored. Backup tools remain optional and are not to be run without a separate request.

## Verified facts versus assumption

- Official Supabase documentation (checked 2026-12-04): included daily backups are for **Pro, Team and Enterprise** projects; PITR is a **separately enabled paid add-on** on those plans. Free projects are recommended to export their own backups. A project being hosted on Supabase does **not**, by itself, prove that Time Travel/PITR is enabled.
- **Directly verified 2026-12-04:** The project belongs to Supabase organization `dyjhtrbiimxtfqspposp`; the connected Supabase organization API returns `plan=free`, `tier=tier_free`. Under the current official eligibility rules, this plan **does not include or qualify for PITR without a plan change**. The available project/SQL tools also expose no active PITR recovery window. Therefore **PITR=NOT_AVAILABLE_UNDER_CURRENT_VERIFIED_PLAN**; do not mark it active or usable based only on the owner's expectation.
- Last read-only check: `platform.schema_migration` held **105** entries; AUTH-14–18 **0/5** applied. No production recovery or migration was performed.
- Supabase-managed database PITR does not restore external object contents or necessarily restore external Cloudflare Worker settings. Account for these separately if used.

Source: [Supabase — Database Backups / PITR](https://supabase.com/docs/guides/platform/backups).

## Release decision and evidence expected

1. **No additional manual-backup job is requested.** Do not treat the existing `scripts/school-production-backup.mjs` / R2 operator runbook as a mandatory owner workflow while this direction stands. The activation validator now supports `backupRestoreRollback.status = waived-by-owner`, only with an owner-verified and independently referenced risk-acceptance evidence record. All other release gates remain required.
2. If the owner later elects **managed PITR as actual recovery**, an authorized operator must confirm that the exact project has an active recoverable window and record non-secret evidence. If instead the owner elects **no backup and no verified recovery**, the signed no-backup waiver path is available without representing PITR as active.
3. The release owner must document the selected path (verified recovery or explicit waiver), exact candidate, possible irreversible data loss, downtime and any Supabase Storage/Cloudflare dependencies. Security must independently approve the overall release. Migration forward-only integrity, authorization and `controlledRecoveryRehearsal` remain mandatory; a synthetic rehearsal is not a genuine production rollback guarantee.
4. If PITR is **not active or not available**, the owner may choose the `waived-by-owner` gate with evidence of accepting **possible permanent loss of live student/finance/account data, irreversible schema damage and lack of point-in-time rollback**. The waiver must be signed by the owner with a separate immutable evidence reference, SHA-256 and UTC timestamp and remain subject to the independent security authorization, `controlledRecoveryRehearsal` and all other gates. It never certifies a restore or alters `productionAuthorized` by itself.
5. AUTH-14–18, authenticated Owner/Staff acceptance and live Worker deployment remain **not completed**. The committed `config/production/activation-evidence.template.json` must keep all pending verification statuses unchanged until genuine evidence exists.

## Status

**NO-MANUAL-BACKUP RELEASE RULE RECORDED — BACKUP GATE MAY BE EXPLICITLY WAIVED BY OWNER — CURRENT SUPABASE PLAN IS FREE AND PITR IS UNVERIFIED — PRODUCTION ADMISSION NOT VERIFIED.** The owner can accept recovery risk without requiring a manual backup; that decision alone does not authorize a migration or deployment.

Tracking: [Production recovery gate #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
