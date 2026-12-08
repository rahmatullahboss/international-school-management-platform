# S07 — Staged HTTP cadence contract and fee UI fail-closed selection

**Date:** 2026-12-08

**Base Main:** `105c570499874b843a09c43ffe9eee909b0e9909`

**Status:** HTTP/UI preparatory implementation. The current deployed finance route continues to accept **only monthly and one-time** writes. No production release, migration or Cloudflare deployment is authorized by this change.

## API contract

`parseFeeDemandMutation` now accepts an **internal, trusted** `{ s07Verified: true }` option to parse three tested advanced schedule frequencies: `weekly`, `quarterly`, and `annually`. Advanced fee generation requires a real Gregorian `occurrenceOn: YYYY-MM-DD` with the normal schedule ID and optional student ID. Unknown and extra fields, invalid leap dates, client-supplied amounts, mixed `month`/`occurrenceOn` keys, forged tenant fields, unsupported `termly` and malformed IDs are rejected.

The live `handleBasicCashCounter` **does not pass this option**, does not consume any S07 environment flag, and still rejects advanced schedule/generation requests with HTTP 400 **before** authentication or database access. The option is a contract test artifact, not a live feature toggle or migration evidence. It must only be connected after a reviewed migration, source verification and authenticated production acceptance.

The old `fee-opening`, `fee-post`, monthly `fee-generate` and monthly/one-time `fee-schedule` payloads remain unchanged.

## Fee Management UI

The finance fee view now names schedule frequencies correctly: monthly, one-time, weekly, quarterly, annually, termly and unknown. Previously all non-monthly rows were mislabeled as one-time.

Advanced schedules returned by an eventual read model remain visible for operator clarity, but their **generation and opening-due selections are disabled**. The submit handler independently confirms the selected schedule is a currently admitted monthly/one-time schedule before constructing any POST, protecting against a synthetic DOM selection of a disabled option. The read-only cadence planner remains a preview and creates no charges.

## Evidence

- TypeScript project references `npx tsc -b --pretty false`: PASS.
- Focused Vitest API parser, existing route and cadence calculation tests: PASS.
- New happy-dom browser component test: PASS. It mounts a mock fee read with seven frequencies, checks correct labels, disabled advanced options for generation and opening, then forges a disabled weekly option in the DOM and verifies that no HTTP POST occurs.
- Focused lint and Prettier required.
- No SQL or financial data writes.

## Remaining

1. Source-pinned forward-only S07 database migration and target historical preflight, independent release approval and restore acceptance.
2. Trusted runtime admission signal based on verified signed migration and DB catalog, not caller input or arbitrary environment variables; only then wire `s07Verified` to live HTTP and new controls.
3. Post-migration real HTTP and browser E2E with session, cross-tenant, partial collection, refund and ledger parity.
4. Published-academic-calendar-based Termly billing separately. Do not invent term boundaries.
