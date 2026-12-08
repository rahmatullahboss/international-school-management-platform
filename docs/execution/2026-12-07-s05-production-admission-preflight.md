# S05 BASIC-29–35 — Production release admission, read-only source/catalog review

**Checked:** 2026-12-07, Asia/Dhaka. **Project:** connected `school-management` PostgreSQL 17.12. **Status:** **BLOCKED_S05_NOT_APPLIED**; **no Production migration, permission change or user-data write authorized or performed.**

## Live read-only evidence

The School Management connection was inspected with **`BEGIN TRANSACTION READ ONLY`** and an 8-second statement timeout; no student, staff, exam, grade or financial detail was read. Only receipt counts and catalog security metadata were returned.

| Verified item | Actual |
| --- | --- |
| AUTH-14–18 | **5/5 applied** |
| BASIC-25–28 | **4/4 applied** |
| BASIC-29–35 | **0/7 applied** |
| BASIC-36, BASIC-37A/B | **0/3 applied** |
| S06-01/02 | **0/2 applied** |
| Runtime-granted signed SECURITY DEFINER functions | **54** |
| S05-29–35 expected tables created early | **0/9** |
| Unexpected pre-receipt S05 tables/functions | **0** |
| S05 catalog issues, missing immutable triggers or exposed grants | **0** at current unapplied baseline |
| Verified preflight state | **BLOCKED_S05_NOT_APPLIED** |
| `production_authorized` | **false** |

Source: `infra/database/verification/school-s05-29-35-production-preflight.sql`. Repeat this before *any* authorized migration, and after each step. A positive schema state alone never authorizes deployment.

## Exact reviewed S05 migration chain (Main)

| Step | Stream | Migration | SHA-256 |
| --- | --- | --- | --- |
| 1 | BASIC-29 | `202612060004_BASIC-29_exam_policy_binding.sql` | `46213127644e60316819b374ebcfedca8a7949d9f12c98e4b8ea2f7720f828e6` |
| 2 | BASIC-30 | `202612060005_BASIC-30_component_grade_preview.sql` | `3daa74007fa687ea6ddfd69914252dcba95477720eaaaec0aea1d20997776f22` |
| 3 | BASIC-31 | `202612060006_BASIC-31_component_marks_commands.sql` | `5e346bb7d23e1d6fcc6b903f2e22417aab53aaefd9e59361dbfff636d8bfecc7` |
| 4 | BASIC-32 | `202612060007_BASIC-32_frozen_gpa_preview.sql` | `7005bbda0dbde82307beb081ea619520b971d94b70f1a0b33da8a243965893cf` |
| 5 | BASIC-33 | `202612060008_BASIC-33_atomic_component_publication.sql` | `dbabe19bbe37909730d8bf610047dcc2800139349369a6588b10367ba760f051` |
| 6 | BASIC-34 | `202612070001_BASIC-34_component_correction_request.sql` | `e3a8cb57d12aaf22f01ac8333edf1af547738213541d0b07a82353011a6a397c` |
| 7 | BASIC-35 | `202612070002_BASIC-35_component_correction_decision.sql` | `795e3c02ec6e74b11a78b7bc2c42abee581bc14e1543a0d7f1eca0a8dc3172e7` |

BASIC-29 adds one authorized signed runtime SQL function (54 → 55). BASIC-31 adds another (55 → 56); later steps through BASIC-35 must preserve 56. S06-01 then requires 56 → 57 and S06-02 requires 57 → 58. The S05 verifier checks exactly these counts plus any subsequent S06 receipt state. This SQL is a source-pinned candidate audit, **not** an authorization to apply the scripts.

## Security and isolated acceptance

The verifier cross-checks all seven exact receipts in order, nine tenant-owned academic tables, FORCE RLS and immutable triggers, two fixed-search-path SECURITY DEFINER entrypoints, grants to only the authorized runtime role, no PUBLIC/anonymous/authenticated API exposure or direct application-table access, and unexpected schema-before-receipt states. Failures get **BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT** or **BLOCKED_SIGNED_RUNTIME_COUNT_DRIFT**.

Synthetic network-isolated PostgreSQL 18 integration checks **PASS** after BASIC-28, after BASIC-29, after BASIC-31, after BASIC-35 and with S06-01/02 applied. Intentional **PUBLIC SELECT** on a private correction table, **PUBLIC EXECUTE** on the signed component function and disabled immutable-history trigger must each be detected as **BLOCKED**; each is restored before subsequent tests. No privilege mutations are performed against Production.

The full S05→S06 combined chain also passed **two cold restores**, all-table fingerprint, row-level-security and role/ACL parity and rollback replay on separate isolated PostgreSQL instances. It did not imply that the live School database had been backed up or migrated.

## Read-only preflight invocation

```sh
psql -X -v ON_ERROR_STOP=1 \
  -f infra/database/verification/school-s05-29-35-production-preflight.sql
```

Synthetic PostgreSQL 18 staging only, with **no Production database connection**:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S05_PROD_PREFLIGHT_QA=1 \
SCHOOL_S06_CANDIDATE=1 SCHOOL_S06_AMENDMENT_CANDIDATE=1 \
SCHOOL_S06_PROD_PREFLIGHT_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 RAYON_NUM_THREADS=1 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

## Still required for actual controlled release

Live database prerequisite presence is verified (AUTH-14–18, BASIC-25–28). Before releasing S05, validate existing external Owner-pilot admission manifest, real authorized pilot tenant and owner-only audience restrictions, current exact source digest/cold-recovery or the already accepted risk-evidence policy, safe transaction/forward-only migration operational support, and current actual production schema hash and privileges.

Apply BASIC-29 through BASIC-35 **only through a separately admitted production release operation**, verifying the read-only preflight and signed runtime login after each migration. BASIC-36/37A/37B are a separate related historical/exam source chain and must not be silently skipped when their features are in release scope.

Only after S05's correct catalog and 56 runtime-signed functions should S06-01 and then S06-02 be considered for separate admission. After ordered migration, deploy exact reviewed API before Web and perform real signed Owner MFA-optional AAL1 calendar publish/amend, AAL2-only independent sensitive-approval denial, staff-denial and tenant-boundary acceptance. The original native Owner's existing school.basic.setup exception is narrowly described in `2026-12-08-s06-owner-optional-mfa-policy.md`; MFA enrollment alone is not a schema-release prerequisite. No historical grade, attendance, timetable or finance data may be implicitly rewritten.

**Production deployment remains BLOCKED** pending the missing S05 migration admission and controlled real Owner session security evidence; no extra certification or duplicate approval gates are introduced.
