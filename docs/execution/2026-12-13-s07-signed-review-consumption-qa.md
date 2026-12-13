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

The first S07-07 test is enclosed in a rollback transaction. A second invocation commits the candidate and synthetic approval history only inside the disposable harness, after all existing finance/browser and recovery gates. It checks old unbound allow denial, forged direct allow, private runtime ACL, missing permission, AAL1, cross-tenant, same-account, wrong source, expired packet, multi-campus rejection, successful independent AAL2 consumption, duplicate review ID and packet hash, immutable history, backdated denial rejection of an old unused packet, removed permission, revoked reviewer session and unchanged review count. First attempts failed because the existing fixture was multi-campus and the direct synthetic session revocation omitted its mandatory reason. The fixture now uses a separate single-campus tenant and the canonical revocation function. No protection was relaxed.

```sh
SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_SIGNED_REVIEW_QA=1 \
SCHOOL_S07_TERMLY_QA=1 SCHOOL_BASIC_V1_HTTP=1 \
SCHOOL_S07_HTTP_ACTIVATION_QA=1 SCHOOL_S07_ATOMIC_GATE_QA=1 \
SCHOOL_S07_TENANT_RELEASE_QA=1 SCHOOL_S07_RELEASE_SHAPE_QA=1 \
SCHOOL_S07_RECOVERY_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 GOMAXPROCS=2 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

PostgreSQL 17 remains the production target by owner decision; PG18 upgrade is not requested. The final PG17 run exited 0, including the rollback fixture, 5/5 existing signed HTTP tests (4 unrelated opt-in tests skipped), original two cold restores, committed S07-07 fixture, real duplicate-consumption and pending-review/denial races, and two further independent cold restores with the committed S07-07 history. The concurrent tests observe actual PostgreSQL lock waits. The committed restore preserves whole-database fingerprints, restricted runtime ACL, review/event bindings and effective denial. Dump SHA-256: `11efe604dc52056cc899c80d06453e7d43e1d46b290b86e7cccfab5e63f0b4bb`; fingerprint: `7df5b5a1a92fdf13bb71bdb5a91e037665602a48334628c2c0d6f1c348bfa509`. The final committed candidate also passed the complete PG18 setup with the same two real concurrency tests, both committed-schema cold restores, and five signed HTTP tests (four unrelated opt-in skips). PG18 committed dump SHA-256: `8bc5700593fc939f597a622f1217b672a25824c0868f5cf7dd887f9f8b04f0c1`; fingerprint: `679ab16c939145a67549f4d329bbeb43d7a0ee6783cd28c4a1a87becca2348ef`. The owner requires PG17/PG18 compatibility, without changing the live PG17 engine. A real managed-engine upgrade still requires its own target-specific rehearsal. Synthetic fixture ID collision and the pre-browser fixed print/photo count mismatch in the later restore were corrected by using a distinct fixture namespace and dedicated post-browser restore contract. The original pre-browser gates remain unchanged. These are real PostgreSQL session-resolution tests with synthetic registered sessions, not real human MFA or external key custody evidence.

## Still required

Trusted controller integration must bind verified packet bytes/digest and real trusted signer identities to actual independently authenticated approver sessions, check current trust/revocation, serialize conflicting review/permission mutations, and use a separately reviewed restricted execution credential and exact target/migration source pins. The trusted controller and its production admission remain unimplemented; the completed concurrency and recovery QA does not itself authorize a deployment. Do not claim production admission, deployment, or real financial UAT. No real keys, accounts, database changes or deployment were performed.
