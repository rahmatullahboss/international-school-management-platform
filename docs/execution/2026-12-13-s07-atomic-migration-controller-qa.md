# S07-09 — atomic migration rehearsal and release boundary

Status: source-only rehearsal. The live managed database stays on PostgreSQL 17; PostgreSQL 18 is a required compatibility target. This is not a production apply controller, authorization, or release.

## What is now covered

`scripts/release-school-s07.mjs --plan` verifies the exact six ordered SQL source digests (S07-01 through S07-05 and S07-07). The bundle digest is `3bc5316a2616ed147e355e5163cd6d49e18e5226888dab7474fdc360e00c6ef8`. No source may silently change. The script never accepts a production database URI or a production apply mode.

`--qa` runs only inside the opt-in network-disabled, disposable PostgreSQL harness. It inspects the actual Docker container, creates a separate database cloned from the populated pre-S07 fixture, and runs the six pinned scripts in one transaction with bounded lock and statement timeouts. It first injects a failure after every migration and the postflight, proves the entire clone fingerprint is unchanged, then commits the valid sequence. It compares legacy invoice, line (excluding the two added columns), journal, payment and allocation evidence before/after. Postflight proves all five existing migration receipts, empty decision and review ledgers, no new release role grants, denial for every tenant, preservation of signed fee writer access and no runtime access to private consumption. A duplicate attempt fails closed with unchanged committed fingerprint. The original fixture database remains unchanged and the clone is dropped. This is a rehearsal of the combined migration, not proof of live-data upgrade or live PostgreSQL engine upgrade.

## Verified evidence

- Full isolated PG17 and PG18 setup, with `SCHOOL_S07_ATOMIC_MIGRATION_QA=1` and all S07-01–08 prerequisites, both exited 0. Both reported `S07_ATOMIC_MIGRATION_REHEARSAL_PASS`, lateRollback, atomicCommit, duplicateRejected, legacyFinancePreserved and sourceUnchanged true, releaseEvents 0 and productionAuthorized false.
- Existing S07 signed HTTP 5/5 per engine (four unrelated opt-in tests skipped), concurrent duplicate/revocation, Ed25519 consumption bridge and double cold restores also passed.
- Four new controller tests, nine bridge tests and fifteen attestation tests: 28/28 PASS. Targeted TypeScript lint, formatting and shell syntax passed.
- Integration runs were on the unchanged controller implementation before documentation/test-only commit; record full clean release CI separately.

## Production handoff (not authorized by this rehearsal)

The six files still contain QA-only release dispositions; S07-07 has no production migration receipt. Before a real apply, independently approve the final production SQL bundle/receipt and exact release commit, verify live history/catalog and backup/recovery evidence, and use the reviewed target-pinned TLS credential. The production controller must pin the approved bundle and consume a real authorized release decision, not a synthetic test packet. The release policy requires independent real operator/reviewer identity, current trust registry and session evidence. No keys, reviewer identities, grants or production release events were created here. Actual signer enrollment, an authorized private execution credential, real production acceptance and the separately authorized Worker rollout remain outstanding. Do not remove the live block or invent evidence to mark release complete.

For a later managed PostgreSQL major-version upgrade, run a real 17-to-18 upgrade/restore rehearsal on an authorized nonproduction copy and compare the catalog and financial evidence before changing the live engine.
