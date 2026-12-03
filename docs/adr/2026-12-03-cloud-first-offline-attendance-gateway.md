# Attendance architecture decision — Cloud-first, optional offline gateway (2026-12-03)

Status: Owner-approved architecture direction; gateway implementation deferred. This ADR is a design and readiness checklist, not a claim of deployed device functionality. Basic V1 must not depend on a local installation.

## Decision and scope
- Central PostgreSQL remains the single canonical business authority. Existing student attendance sessions/records/finalization, arrival/departure evidence, HR staff attendance and correction workflows remain authoritative.
- Cloud-first: manual attendance and existing authorized cloud workflows continue unchanged. Direct device mode is optional and only enabled after existing device commissioning gates pass.
- Future Local Gateway mode is opt-in per school/campus/device, settings-driven; direct and gateway mode share the canonical ingestion and attendance projection path. Never create a parallel official attendance database or change teacher finalization rules. Local SQLite is a durable transport queue/cache only.
- No gateway installer, production route, schema migration, UI toggle or new runtime dependency is requested in this documentation-only phase. No premature provider or hardware lock-in.

## Existing implementation to reuse (local workspace inspected)
- docs/execution/2026-12-02-hms-zkteco-reuse.md: pinned HMS protocol reuse, strict ATTLOG parsing, time normalization, event replay keys and explicit firmware policy. Reuse packages/modules/attendance/src/zkteco/; do not rebuild the device protocol independently.
- infra/database/post-integration-migrations/202612020022_BASIC-22_device_adapter.sql: attendance.basic_device, basic_device_enrollment, immutable basic_device_punch, attendance_sync_batch, basic_device_identity and basic_device_ingest. Existing ingestion checks credential, campus, effective enrollment and immutable event identity; batch is atomic, 1–100 events, max JSON text 131072 bytes. Exact replays are acknowledged; conflicting events rejected. Device enabled defaults false and generic runtime has no grants. Current source does NOT establish live device support, deployment or approved projection.
- Teacher roll-call/finalization remains authoritative. Device arrival is evidence, not automatic Present/Absent. Staff punches may be projected under existing approved shift/correction policy. No second daily attendance table.
- Existing code uses Asia/Dhaka for device qualification; preserve Bangladesh behavior; any later timezone generalization requires explicit testing. Existing ingest performs per-row loops/lookups: batching reduces network/transaction overhead, not necessarily logical row writes. Future set-based improvements require measured regression and replay equivalence.

## Target flow (future)
Device -> local authenticated/isolated ADMS/TCP adapter -> durable SQLite outbox -> HTTPS authenticated batch API -> same restricted canonical ingestion -> existing attendance evidence and approved projections.
Direct device -> authorized cloud adapter -> same canonical ingestion.
Local heartbeat/command polling stays on LAN; gateway sends bounded cloud status separately. No direct PostgreSQL access or database credentials in gateway. No biometric template, image or fingerprint payload uploaded. Go + SQLite WAL, Windows Service/systemd and local browser admin are candidate implementation defaults, subject to later review.

## Contract to preserve now and implement when required
1. Transport-neutral normalized immutable event identity, same sourceEventKey for the same physical device event regardless of direct/gateway transport; retain device alias/serial binding, enrollmentCode, occurredAtUtc, machineStatus, verificationMethod. Preserve historical enrollment effective dates, stable person type and campus; never trust caller tenant ID or map by name.
2. Versioned batch API design: separate scoped, rotatable gateway credential; server maps gateway to permitted tenant/campus/device and authenticates each source. Batch ID/request digest + per-event key; retries, overlapping batches and lost acknowledgments must not duplicate rows or notifications. Reuse current ingest/receipts via restricted service or reviewed adapter, not generic service-role grants. No public endpoint or API path reserved as live in this phase.
3. For V1-compatible ingestion split by physical device and cap at 100 rows / 128 KiB JSON text (smaller envelope limits if needed). Current ingest is all-or-nothing; do not treat rejected/unknown mappings as accepted. Hold rejected batches for review or isolate offending events with deterministic replay-safe splitting; no silent drops. Durable ACK only after server commit and accepted/replayed count reconciliation. Store batch receipts locally until resolved.
4. Local queue: persist before device acknowledgment, survive restart/power failure; ordered replay, exponential backoff with jitter, bounded concurrency, disk-full alarms and explicit backpressure. Retain unacknowledged rows; purge acknowledged local records only under configured retention. Local data encryption/access control and minimal versioned mapping cache; cloud revalidates mappings. No fallback to unsafe plaintext WAN or silent direct-mode failover.
5. Future settings: Direct Cloud (default where commissioned) / Local Gateway (opt-in); configurable sync interval (initial 1–5 minutes, flush on row/size bound), gateway health interval (initial 15 minutes), per-device assignment, status/last sync, queue depth, rejected events, credential rotation/revocation, audit and explicit migration/cutback. No dual ownership; drain/reconcile at mode switch, use stable event identities during cutover.
6. Monitor cloud requests by endpoint/device (including getrequest/heartbeat), Worker CPU, DB query/transaction rates, row writes, queue age, duplicate/conflict rate, ingress latency, notification idempotency and school/campus fairness. Use empty-batch suppression and staggered sync. Compare measured baseline before introducing gateway; no promised cost or throughput without load tests.

## Phasing / activation
- NOW (Basic V1): retain existing cloud/manual workflow and disabled-by-default device admission; preserve batch/replay identity and canonical boundaries in all changes. Documentation and readiness only; no claim that an external gateway can currently connect.
- LATER: when measured device polling/attendance traffic, offline reliability, cost or school demand warrants, audit latest main and commission direct adapter if not already qualified. Implement secure versioned gateway enrollment/batch/status transport, local durable service and settings. No big-bang rewrite; additive reviewed migration only if schema gap demonstrated.
- PILOT: one consenting school, real supported device/firmware, isolated staging and restricted roles, then controlled production pilot. Keep manual fallback and reversible device assignment. Scale by measured results, not arbitrary school count.

## Future acceptance gates (not executed by this ADR)
- Same event via direct and gateway yields one immutable record and one authorized projection; exact retry/overlap, changed-payload conflict, concurrent replay and lost ACK tested.
- Cross-school/campus/device enrollment and revoked credential denied; unknown/stale enrollment quarantined; no biometric upload; restricted DB role and TLS verified.
- Network outage/restart/disk pressure, delayed and overnight events, clock skew, reconnect backlog and partial failures; all events reconciled with zero silent loss.
- Teacher attendance/corrections, staff summary, family reports and notifications remain correct; manual flow remains available and no automatic absence from missing scans.
- Compare 1/10/100+ school simulated workloads and a representative morning burst: request volume, CPU, DB queries/transactions/rows, sync delay and fairness; confirm actual machine compatibility before go-live.
- Upgrade/rollback, signed installer, local retention and secure support runbook; owner approves activation. Document exact reviewed SHA and results.

References: existing HMS reuse handoff above; BASIC-22 device adapter migration; existing attendance module and canonical sync batch. Review current Main before implementation because the inspected workspace is a dirty, older checkout. This document does not supersede current deployment/security gates.
