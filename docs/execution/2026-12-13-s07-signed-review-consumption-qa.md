# S07-07 — private signed-review consumption (isolated QA)

Disposition: source-only candidate; not in a production migration manifest, not authorized to activate recurring fees.

The S07-06 offline verifier verifies independent Ed25519 signatures against externally pinned trust, evidence, tenant and exact source. S07-07 adds a proposed private PostgreSQL consumption boundary for a future trusted controller. It is not a standalone signature verifier. Never call it with unverified packet data or grant it to browser/application runtime roles.

## Candidate

- Requires the S07-05 receipt; creates an immutable review-consumption table with unique review ID and unique packet digest, distinct account/session identities, bounded review time, and the exact S07-01–05 proposal bundle digest.
- Introduces separate AAL2 operate/review permissions but grants neither to any real role.
- Uses the canonical locked session resolver and current permission evaluator, requires active tenant and two distinct identities within the same single-campus tenant.
- Consumes a review and appends its matching allow event atomically. A historical unbound allow or direct new unbound allow cannot activate the writer.
- Retains the existing tenant release advisory lock, assigns event timestamp and ordering inside the lock, rejects review packets issued before or at the latest denial, and cannot reuse a consumed review ID or packet hash. Denial remains an append-only release event.
- The review expiry and approver-session validity constrain consumption; an admitted release persists until an explicit deny. This is not continuous session-based authorization of an already activated release.

## Verified disposable database QA

Both PostgreSQL 17 and 18 network-isolated setup runs exited 0, including the new SQL test, legacy S07-01–05 signed finance regression, five actual signed HTTP browser tests (four unrelated opt-in tests skipped), and two independent cold restores of the existing committed S07-01–05 schema and financial fixtures.

The new S07-07 test is enclosed in a transaction that rolls back candidate DDL, synthetic tenant, accounts, grants and review events. It checks old unbound allow denial, forged direct allow, private runtime ACL, missing permission, AAL1, cross-tenant, same-account, wrong source, expired packet, multi-campus rejection, successful independent AAL2 consumption, duplicate review ID and packet hash, immutable history, backdated denial rejection of an old unused packet, removed permission, revoked reviewer session and unchanged review count. First attempts failed because the existing fixture was multi-campus and the direct synthetic session revocation omitted its mandatory reason. The fixture now uses a separate single-campus tenant and the canonical revocation function. No protection was relaxed.

```sh
SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_SIGNED_REVIEW_QA=1 \
SCHOOL_S07_TERMLY_QA=1 SCHOOL_BASIC_V1_HTTP=1 \
SCHOOL_S07_HTTP_ACTIVATION_QA=1 SCHOOL_S07_ATOMIC_GATE_QA=1 \
SCHOOL_S07_TENANT_RELEASE_QA=1 SCHOOL_S07_RELEASE_SHAPE_QA=1 \
SCHOOL_S07_RECOVERY_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 GOMAXPROCS=2 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

Repeat with `postgres:18`. The S07-07 assertions use real PostgreSQL canonical session resolution with synthetic registered sessions; they do not prove a real human MFA challenge or external key custody. Browser and cold restore results concern S07-01–05, not the rolled-back S07-07 candidate.

## Still required

Trusted controller integration must bind verified packet bytes/digest and real trusted signer identities to actual independently authenticated approver sessions, check current trust/revocation, serialize conflicting review/permission mutations, and use a separately reviewed restricted execution credential and exact target/migration source pins. S07-07 needs dedicated concurrent consumption/revocation and committed-schema restore acceptance before release. Do not claim production admission, deployment, or real financial UAT. No real keys, accounts, database changes or deployment were performed.
