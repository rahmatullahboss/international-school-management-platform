# S05 BASIC-37B — immutable correction source provenance migration

Date: 2026-12-07. **Source-only stage**, after S05 BASIC-29 through BASIC-37A. No live Supabase/Cloudflare action.

## What changes

BASIC-37B adds `source_snapshot_id`, `source_hash` and `source_revision_seq` to the existing canonical correction request link and immutable decision receipt. It backfills the original published subject snapshot, original release evidence hash and revision sequence 0 for **all** historical rows. New canonical first-correction requests and decisions automatically capture that same exact original source via private BEFORE INSERT triggers. Both records require non-null tenant-scoped source snapshot FKs, lowercase SHA256 shape and a nonnegative revision sequence.

The one-time historical backfill temporarily disables only the named immutable-row UPDATE triggers inside the **same atomic migration transaction**, then restores them before committing. Neither trigger is disabled in a runtime function, and the new source fields remain immutable after the transaction.

No existing assessment result, publication, GPA, grade calculation snapshot, business audit or receipt is updated. The BASIC-35 one-approved-subject unique index, previously signed approval gates and once-only correction guard remain unchanged. There is no app/runtime table grant or public function EXECUTE.

## Executed isolation QA

- PostgreSQL 17 and PostgreSQL 18: historical 2 request and 2 decision source provenance backfill PASS.
- First-correction signed teacher request **after migration** captures exact original SHA/snapshot and sequence 0; exact-key replay returns existing request; original result and published snapshots unchanged PASS.
- New app runtime privileges remain denied; original immutability triggers and unique one-approved-subject index confirmed enabled.
- Canonical signed S05 BASIC-29–37B tests, runtime credential integrity, FORCE RLS/ACL role parity and **two independent cold restores** PASS on PG17 and PG18.

## Still required before repeated correction

The first approved correction is **still** the only approved correction for one subject. The next independently-reviewed stage must change (1) signed teacher effective-source/hash compare-and-swap, (2) canonical link capture, (3) independent approved decision and next source-hash chain, (4) frozen component input/GPA calculations, (5) latest-per-subject Gradebook and verified family readback **atomically**. Tests must exercise two approved corrections, stale/parallel conflicts and source immutability. Do not drop BASIC-35's unique index or change trigger without all of these passing.

Production admission remains a different workstream (issue #306); Source Main merge does not deploy or migrate live school data. Owner's backup-risk waiver is not a live tenant-security signoff.
