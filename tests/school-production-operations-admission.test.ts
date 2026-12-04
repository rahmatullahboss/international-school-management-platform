import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
function readJson(path: string): Record<string, unknown> {
  const text = readFileSync(fileURLToPath(new URL(path, root)), 'utf8');
  // Wrangler JSONC currently uses trailing commas but no comments.
  return JSON.parse(text.replace(/,\s*([}\]])/gu, '$1')) as Record<string, unknown>;
}

type Env = {
  name: string;
  hyperdrive?: Array<{ binding: string; id: string }>;
  triggers?: { crons?: string[] };
  vars: Record<string, string>;
};

const config = readJson('apps/platform-api/wrangler.jsonc');
const environments = config.env as Record<string, Env>;
const production = environments.production;
const staging = environments.staging;
const projection = readJson('config/production/projection-operations-policy.json');
const incident = readJson('config/production/incident-response-evidence-retention-policy.json');
const release = readJson('config/production/activation-evidence.template.json');

describe('Agent C production operations configuration (not live certification)', () => {
  it('declares a bounded scheduled projection Worker in production and staging', () => {
    expect(production.triggers?.crons).toEqual(['*/5 * * * *']);
    expect(staging.triggers?.crons).toEqual(['*/5 * * * *']);
    expect(production.vars.RUNTIME_PROJECTION_WORKER_BATCH_SIZE).toBe('20');
    expect(production.vars.RUNTIME_PROJECTION_WORKER_MAX_ATTEMPTS).toBe('5');
    expect(production.vars.RUNTIME_PROJECTION_WORKER_ID).toBe('projection-worker-production-01');
    expect(production.vars.RUNTIME_PROJECTION_WORKER_SOURCE).toBe('database');
  });

  it('requires independently bound runtime and projection database credentials', () => {
    expect(production.vars.DATABASE_TRANSPORT).toBe('hyperdrive');
    const ids = production.hyperdrive ?? [];
    expect(ids.map((x) => x.binding)).toEqual(['DATABASE_HYPERDRIVE', 'PROJECTION_HYPERDRIVE']);
    expect(ids.every((x) => typeof x.id === 'string' && /^[a-f0-9]{32}$/u.test(x.id))).toBe(true);
    expect(ids[0]?.id).not.toBe(ids[1]?.id);
    expect(production.vars.AUTH_NATIVE_ENABLED).toBe('true');
  });

  it('cannot mistake required-external alerts, monitors, and people for live evidence', () => {
    const projectionBindings = projection.externalBindings as Record<string, unknown>;
    const incidentBindings = incident.externalBindings as Record<string, unknown>;
    for (const required of [
      'primaryAlertDestination',
      'secondaryAlertDestination',
      'primaryOperationsOwner',
      'secondaryOperationsOwner',
      'pollerSchedule',
      'monitorCredential',
      'recoveryCredential',
    ]) {
      expect(projectionBindings[required]).toBe('required-external');
    }
    for (const required of [
      'incidentSystem',
      'evidenceStore',
      'primaryIncidentOwner',
      'secondaryIncidentOwner',
      'securityOwner',
      'primaryAlertDestination',
      'secondaryAlertDestination',
    ]) {
      expect(incidentBindings[required]).toBe('required-external');
    }
    expect(projection.productionAuthorized).toBe(false);
    expect(incident.productionAuthorized).toBe(false);
  });

  it('preserves external Management V2 approvals and owner no-backup waiver gate', () => {
    expect(release.schemaVersion).toBe(2);
    expect(release.contractId).toBe('production-activation-evidence-management-v2');
    expect(release.productionAuthorized).toBe(false);
    expect(release.releaseCommit).toBeNull();
    const gates = release.gates as Record<string, { status: string }>;
    expect(Object.keys(gates)).toHaveLength(13);
    expect(Object.values(gates).every((gate) => gate.status === 'pending-external')).toBe(true);
    expect(gates.backupRestoreRollback.status).toBe('pending-external');
    const approvals = release.authorizations as Record<string, { status: string }>;
    expect(Object.keys(approvals).sort()).toEqual(['ownerAuthorization', 'securityAuthorization']);
    expect(Object.values(approvals).every((gate) => gate.status === 'pending-external')).toBe(true);
  });
});
