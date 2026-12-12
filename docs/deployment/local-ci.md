# Local CI and release policy

Owner decision: all CI validation runs on the development machine or an owner-controlled local runner, not GitHub-hosted Actions. GitHub is source control and review only. No automatic push/PR/schedule CI, staging deploy or dependency provenance workflows. Historical workflows remain manual-only for reference; do not dispatch them. If repository-level Actions access is to be disabled too, the repository administrator must turn it off in Settings → Actions → General. Do not bypass required checks or alter quality thresholds to get a release through.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run ci:local -- --plan` | Print the exact local web/API gate plan without running commands. |
| `npm run ci:local -- --self-test` | Test the runner's fail-closed status and gate plan. |
| `npm run ci:local:quick -- --allow-dirty` | Development diagnostic: format, lint, architecture, security/policy, typecheck, full coverage, build and budget. Not merge evidence. |
| `npm run ci:local` | Full web/API release verification from a clean exact-commit checkout. |
| `npm run ci:local:mobile` | Flutter/Dart analyze, test, native configuration and Android debug APKs. |
| `npm run ci:local:all` | Web/API and mobile release verification. |

For a targeted diagnostic, use `npm run ci:local:quick -- --allow-dirty --gate=typecheck` (repeat `--gate=...` as needed). The runner automatically includes prerequisite checks. All six existing Playwright browser suites use one worker and zero automatic retries by default, so the whole suite fits bounded local CPU/process resources and genuine failures stay visible. None of the original browser tests are excluded. For environments with command time limits, a clean full run supports `npm run ci:local -- --max-gates=9` and continuation with `npm run ci:local -- --resume=<receipt-directory-name> --max-gates=4`. Exit 3 means PAUSED, not a release pass. Resume accepts only explicitly paused receipts for the same clean commit, lockfile, complete gate plan and hashed successful logs. Continue until all gates pass and the final receipt says LOCAL_PASS; do not resume a timed-out RUNNING or failed receipt. The receipt is checkpointed after every gate; an interrupted run retains status `RUNNING`, never `LOCAL_PASS`.

Use Node 22.22+, npm 10.9+, Git, Docker with pre-pulled `postgres:17` and `postgres:18` images, Python 3 and Chromium installed via `npx playwright install chromium` (system dependencies must already be installed). For mobile, use Flutter 3.44.7 and the Android SDK. Set `LOCAL_CI_WORKERS=2` (default) to limit Vitest CPU/process usage; allowable range is 1–8. A clean web release performs `npm ci` for reproducible lockfile resolution. `--reuse-deps` and `--allow-dirty` are diagnostics only, never release admission.

## S05 signed HTTP matrix

Full `web` and `all` profiles include four separately receipted S05 gates: `pg17-s05-native-release-http`, `pg18-s05-native-release-http`, `pg17-s05-family-http`, and `pg18-s05-family-http`. The Native gates run the reviewed 11-step migration rehearsal, original Owner component publication/correction and independent Native AAL2 Exam Publisher authorization/revocation; the Family gates use the signed published-result fixture and Student/Guardian bearer scope and revocation checks. Each gate starts its own disconnected disposable database. Optional `SCHOOL_*` flags and external School connection settings are discarded from the inherited environment for these four steps; the reviewed plan supplies the exact flags. The quick profile intentionally omits this matrix.

For a single-gate diagnostic use `npm run ci:local -- --allow-dirty --gate=pg17-s05-native-release-http` (substitute any of the four IDs). Diagnostic receipts are not full local CI passes or Production UAT. The family issuer and invitation delivery are isolated test fixtures; real account onboarding and live release approval remain separate.

## Evidence and safety

The runner captures each command's exit status, duration, private log, exact Git HEAD, lockfile SHA-256, timestamps, and clean-tree status. Receipts are stored in ignored `.tmp/local-ci/<head>-<unique>/receipt.json`. Failed or blocked steps yield FAIL; dirty/quick/reused dependency runs cannot produce LOCAL_PASS. A clean LOCAL_PASS applies only to that profile and exact SHA. No GitHub runner or background automation is needed. A new SHA invalidates the prior receipt; rerun affected validation and the release profile.

PostgreSQL runs in network-isolated disposable Docker containers without published ports, persistent database volumes, or production credentials. Full web includes the existing canonical migrations, Basic V1 signed browser HTTP, populated backup/restore, second-restore rollback, persona/admissions/mobile migrations, runtime credential checks, browser regression, management/print acceptance (when implemented), frozen dependency audit, provenance and Worker dry runs. Default coverage preserves the repository's existing thresholds. Do not use a production DB URL for tests. The legacy live Neon HTTP transport check is not run by local-only CI; if required for deployment, verify separately from the local machine with an approved disposable database credential, not production data. Registry audit/package installation can access the npm registry; neither uses a GitHub-hosted runner.

## Merge and deployment

1. Freeze the reviewed candidate SHA in a clean local checkout.
2. Run the appropriate full profile. Repair every genuine failure; preserve thresholds and production security controls.
3. Record the receipt summary in the PR or release checkpoint (never publish secrets/raw sensitive logs). Merge only after exact-candidate local PASS and any separately required approval checks. Do not start GitHub Actions.
4. Verify production backup/rollback, database migration receipt, runtime configuration and authenticated live smoke from the owner-controlled environment. Local PASS is not production admission. Deploy only after applicable release gates pass; record exact deployed versions.

For existing branch protections that require hosted GitHub checks, replace that administrative requirement with the documented local release policy under explicit owner authorization; do not force-merge around protections. This policy does not certify an already-failed release.
