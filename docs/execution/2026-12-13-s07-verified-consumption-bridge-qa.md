# S07-08 — verified review consumption bridge (disposable QA)

Disposition: source-only controller building block. No production authorization, migration or database write path is enabled.

The S07-06 verifier authenticates two independent Ed25519 signatures over the review scope and pinned evidence/trust digests. The S07-07 private SQL function enforces current canonical AAL2 session resolution, permissions, independent accounts, review uniqueness and tenant-locked denial.

The bridge in `scripts/prepare-s07-verified-consumption.mjs` connects those two contracts. It parses bounded UTF-8 evidence, verifies exact proposal and consumption SQL source pins, verifies the signed evidence bytes against their independently pinned digest, and matches the two signer accounts and exact session UUIDs to session identities supplied independently by the trusted caller. A canonical packet digest is independent of incidental review JSON formatting. The resulting frozen arguments are suitable for parameterized execution of the private SQL function. The helper has no network access, database connection, production grant or deployment mode.

## Acceptance

- 9 bridge unit tests and 15 existing signature tests passed.
- TypeScript, changed TypeScript lint, formatting and shell syntax passed.
- Real Ed25519 fixture keys sign a review with exact session evidence. The network-isolated harness uses parameterized psql variables and the private SQL function to verify first consumption, replay rejection, and rejection after canonical session revocation. Each bridge transaction rolls back and preserves the two committed review records and effective denial. No private key is written to disk.
- PG17 and PG18 complete isolated setup both exited 0, including S07-07 actual two-connection concurrency, S07-08 bridge, existing signed HTTP 5/5 per engine (four unrelated opt-in skips), and original and committed S07-07 double cold restores. The bridge QA ran against the working candidate before its evidence documentation commit; the signed release commit is synthetic QA context, not a real release approval.
- PG17 committed dump SHA-256: `97592ca8ca6dbdc57bd5a7d39cbd316bb59079f9ae489c02512c5b624438bb0d`; fingerprint: `387e0e0b910c8dfe850f72d2cb235a42d0c38d66f0d88838b67e93cec30eb4f2`.
- PG18 committed dump SHA-256: `acf76fb33e520e38fd70b8c3449aa8d206726c59a1b7c0a2aca7c81a6cc3fd62`; fingerprint: `39f258c346e947c93d64d47031f09451db40610013e7b0935e1078cefe594454`.

Run the existing `SCHOOL_S07_SIGNED_REVIEW_QA=1` setup with all documented S07-01–05 prerequisites, separately for `postgres:17` and `postgres:18`. The bridge integration refuses non-isolated containers.

## Remaining production integration

The caller-supplied session identities must come from actual independently authenticated sessions, never merely from a submitted packet. A real controller must independently pin the exact approved release commit and current trust registry, verify key enrollment and revocation, acquire an authorized private execution credential, and apply independently reviewed production migrations with source/target checks. Those are not implemented by this pure bridge or its synthetic integration test. The managed database remains PG17; PG18 compatibility is maintained by dual-engine acceptance, not a claim of successful managed-engine upgrade.
