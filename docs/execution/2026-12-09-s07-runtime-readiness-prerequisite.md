# S07 recurring billing — schema readiness prerequisite

**Review date:** 2026-12-09

**Base Main:** `0600d639df928b5be6b6f171e236536342235234`

**Scope:** Verification-only API helper and isolated PostgreSQL source-parity tests. No Production billing activation, migration admission, release switch, financial write or live database connection.

## What is added

`apps/platform-api/src/s07-recurring-schema-readiness.ts` contains a single read-only PostgreSQL catalog `SELECT`. It verifies the exact S07-01 schema receipt, supported PostgreSQL major version, canonical signed fee-writer definition and runtime grant, eight named private billing helpers, six enabled provenance triggers on their expected tables, both validated service-range constraints, the quarterly frequency constraint, date-range columns and absence of QA-only helper names.

`inspectS07RecurringSchemaReadiness(database)` returns `true` **only when one exactly shaped row contains nine literal Boolean `true` values**. Any missing/false/null/extra field, permission failure, disconnect or unexpected row count returns `false`. It does not accept user data, environment flags or an asserted release status; it never issues a mutation.

`tests/integration/verify-s07-runtime-query-source.py` ensures the exact API-owned query is the SQL used by the opt-in Docker/PostgreSQL tests. The generated verification file is `infra/database/verification/s07-runtime-schema-readiness.sql`. Neither is an executable migration source. A trusted administrative release decision is **not** supplied by the query. This checker is intentionally **not wired into the live HTTP handler**; the default fee HTTP route still denies advanced invoice mutations before database access.

## QA results

- Focused API tests: **10/10 PASS** — 4 strict readiness tests plus 6 existing finance route tests.
- Negative readiness cases cover each required database condition with false/null/forged values, extra/missing rows and DB errors.
- TypeScript project-reference build, ESLint and formatting checks PASS.
- Real isolated **PostgreSQL 18.6 and PostgreSQL 17** runs both EXIT 0: before applying S07-01, readiness is blocked; after the exact source-pinned, atomic S07-01 migration and receipt it becomes catalog-ready. Historic ledger-risk rejection, posted quarterly synthetic invoice, partial collection, ACL/trigger postflight, two independently cold-restored databases and remaining BASIC regression pass on both versions.
- The migration is still absent from every Production migration manifest. No connection to the real School database was made; no live history preflight, deployment or tenant UAT is claimed.

## Release blockers

S07-01 needs independent source/security review, an actual pinned School Production PostgreSQL target/TLS read-only inspection (and historical fee anomaly reconciliation where necessary), a verified live recovery checkpoint and explicit release-operator approval. A trusted separately reviewed runtime activation change must additionally verify the source-pinned migration receipt and reject calls whenever catalog or operator admission is invalid. Only then may Weekly/Quarterly/Annual HTTP/UI writes be enabled with real signed end-to-end tests. Academic Calendar-authoritative Termly recurrence remains out of scope.

**No Production schema, data, API, or web deployment performed.**
