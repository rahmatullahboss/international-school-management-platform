# Contributing

## Required workflow

1. Work only in the branch/worktree assigned by `docs/execution/03-agent-board.json`.
2. Preserve module ownership and request shared-contract changes through the documented process.
3. Add a failing characterization or behavior test before implementation code.
4. Run local CI (`npm run ci:local` or the applicable full profile) before requesting merge. See [Local CI and release policy](docs/deployment/local-ci.md). Do not trigger GitHub-hosted CI; attach the exact-SHA local receipt summary.
5. Never commit secrets, real student data, production exports, or restricted third-party source.

## Commit policy

Use focused commits with an imperative Conventional Commit-style subject. Checkpoint commits must include only the current stream's owned paths and tracker evidence.
