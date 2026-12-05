import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const templatePath = fileURLToPath(
  new URL('../config/production/owner-pilot-admission.template.json', import.meta.url),
);
const checkpointNames = [
  'candidateIntegritySecurity',
  'tenantAndAudienceIsolation',
  'liveMigrationPreflight',
];
const evidenceKeys = ['status', 'evidenceRef', 'evidenceSha256', 'verifiedAt', 'verifiedByRole'];
const gitSha = /^[0-9a-f]{40}$/u;
const digest = /^[0-9a-f]{64}$/u;
const tenantUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const opaqueReference = /^evidence:\/\/[A-Za-z0-9][A-Za-z0-9._/-]{2,255}$/u;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const prohibited = [
  /https?:\/\//iu,
  /postgres(?:ql)?:\/\//iu,
  /bearer\s+/iu,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{6,}/iu,
  /(?:password|passwd|client[_-]?secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\s*[:=]/iu,
];

function fail(message) {
  throw Error(`owner pilot admission invalid: ${message}`);
}

function exactKeys(object, keys, path) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    fail(`${path} must be a plain object`);
  }
  const actual = Object.keys(object).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) {
    fail(`${path} has missing or unapproved fields`);
  }
}

function scanForSecrets(value, path = 'manifest') {
  if (typeof value === 'string') {
    if (prohibited.some((pattern) => pattern.test(value)))
      fail(`${path} contains raw URLs or secrets`);
  } else if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) scanForSecrets(item, `${path}[${index}]`);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) scanForSecrets(item, `${path}.${key}`);
  }
}

function validateRecord(record, name, { risk = false } = {}) {
  exactKeys(record, evidenceKeys, name);
  if (record.status === 'pending-external') {
    for (const key of evidenceKeys.slice(1)) {
      if (record[key] !== null) fail(`${name} pending evidence must be null`);
    }
    return;
  }
  if (record.status !== (risk ? 'waived-by-owner' : 'verified')) {
    fail(`${name} status is not permitted`);
  }
  if (typeof record.evidenceRef !== 'string' || !opaqueReference.test(record.evidenceRef)) {
    fail(`${name} requires an opaque evidence reference`);
  }
  if (typeof record.evidenceSha256 !== 'string' || !digest.test(record.evidenceSha256)) {
    fail(`${name} requires an exact lowercase SHA-256 evidence digest`);
  }
  if (
    typeof record.verifiedAt !== 'string' ||
    !utc.test(record.verifiedAt) ||
    !Number.isFinite(Date.parse(record.verifiedAt))
  ) {
    fail(`${name} requires a valid UTC timestamp`);
  }
  const allowedRole = {
    candidateIntegritySecurity: ['engineering', 'security'],
    tenantAndAudienceIsolation: ['security', 'operations'],
    liveMigrationPreflight: ['engineering', 'operations'],
    noBackupRiskAcceptance: ['owner'],
  }[name];
  if (!allowedRole?.includes(record.verifiedByRole)) fail(`${name} has an invalid verifier role`);
  if (risk && !record.evidenceRef.startsWith('evidence://release/waivers/backup/')) {
    fail('no-backup waiver requires distinct owner-risk evidence');
  }
}

export function validateOwnerPilotAdmission(manifest, options = {}) {
  const { expectedCommit = null, requireTemplate = false } = options;
  exactKeys(
    manifest,
    [
      'schemaVersion',
      'contractId',
      'environment',
      'pilotAuthorized',
      'productionAuthorized',
      'releaseCommit',
      'scope',
      'checkpoints',
      'noBackupRiskAcceptance',
      'postDeploy',
    ],
    'manifest',
  );
  if (
    manifest.schemaVersion !== 1 ||
    manifest.contractId !== 'school-basic-v1-owner-pilot-admission-v1'
  ) {
    fail('only the versioned owner-pilot contract is accepted');
  }
  if (manifest.environment !== 'production') fail('only a production-scoped pilot is supported');
  if (typeof manifest.pilotAuthorized !== 'boolean' || manifest.productionAuthorized !== false) {
    fail('pilotAuthorized must be boolean and general production cannot be authorized here');
  }
  if (manifest.releaseCommit !== null && !gitSha.test(manifest.releaseCommit)) {
    fail('releaseCommit must be null or an exact 40-hex Git SHA');
  }
  exactKeys(manifest.scope, ['tenantId', 'accessMode', 'publicRollout'], 'scope');
  if (manifest.scope.tenantId !== null && !tenantUuid.test(manifest.scope.tenantId)) {
    fail('pilot tenant must be a canonical lowercase UUID');
  }
  if (
    manifest.scope.accessMode !== 'isolated-owner-pilot' ||
    manifest.scope.publicRollout !== false
  ) {
    fail('pilot scope must remain isolated and may not authorize public rollout');
  }
  exactKeys(manifest.checkpoints, checkpointNames, 'checkpoints');
  for (const name of checkpointNames) validateRecord(manifest.checkpoints[name], name);
  validateRecord(manifest.noBackupRiskAcceptance, 'noBackupRiskAcceptance', { risk: true });
  exactKeys(manifest.postDeploy, ['ownerUat', 'monitoringAndAlerts'], 'postDeploy');
  if (
    manifest.postDeploy.ownerUat !== 'pending-owner-test' ||
    manifest.postDeploy.monitoringAndAlerts !== 'pending-live-rehearsal'
  ) {
    fail('post-deploy Owner UAT and monitoring may not be declared complete at pilot admission');
  }
  scanForSecrets(manifest);

  if (expectedCommit !== null) {
    if (!gitSha.test(expectedCommit) || manifest.releaseCommit !== expectedCommit) {
      fail('exact releaseCommit does not match approved source');
    }
  }

  if (manifest.pilotAuthorized) {
    if (manifest.releaseCommit === null || expectedCommit === null) {
      fail('pilot admission requires an externally pinned exact release commit');
    }
    if (manifest.scope.tenantId === null) {
      fail('pilot admission requires a real isolated tenant UUID');
    }
    if (!checkpointNames.every((name) => manifest.checkpoints[name].status === 'verified')) {
      fail('all three engineering checkpoints must be evidenced before pilot admission');
    }
    if (manifest.noBackupRiskAcceptance.status !== 'waived-by-owner') {
      fail('the owner-accepted no-backup risk must be evidenced without fabricating a restore');
    }
    const records = [
      ...checkpointNames.map((name) => manifest.checkpoints[name]),
      manifest.noBackupRiskAcceptance,
    ];
    if (
      new Set(records.map((record) => record.evidenceRef)).size !== records.length ||
      new Set(records.map((record) => record.evidenceSha256)).size !== records.length
    ) {
      fail('different engineering checkpoints and owner-risk waiver must have distinct evidence');
    }
  }

  if (requireTemplate) {
    if (
      manifest.pilotAuthorized ||
      manifest.releaseCommit !== null ||
      manifest.scope.tenantId !== null
    ) {
      fail('the committed pilot template cannot contain a tenant or release authorization');
    }
    if (checkpointNames.some((name) => manifest.checkpoints[name].status !== 'pending-external')) {
      fail('the committed pilot template must leave all engineering checkpoints pending');
    }
    if (manifest.noBackupRiskAcceptance.status !== 'pending-external') {
      fail('the committed pilot template must leave owner risk evidence pending');
    }
  }
  return true;
}

const currentScript = fileURLToPath(import.meta.url);
if (process.argv[1] === currentScript) {
  const argumentsList = process.argv.slice(2);
  try {
    if (argumentsList.length === 1 && argumentsList[0] === '--template') {
      validateOwnerPilotAdmission(JSON.parse(readFileSync(templatePath, 'utf8')), {
        requireTemplate: true,
      });
      console.log('Owner-led pilot admission template: fail-closed validation PASS.');
    } else if (
      argumentsList.length === 4 &&
      argumentsList[0] === '--manifest' &&
      argumentsList[2] === '--expected-commit'
    ) {
      const manifest = JSON.parse(readFileSync(argumentsList[1], 'utf8'));
      validateOwnerPilotAdmission(manifest, { expectedCommit: argumentsList[3] });
      if (!manifest.pilotAuthorized) fail('manifest is valid but the pilot is NOT authorized');
      console.log(
        'Scoped owner pilot admission record validated; general production remains unauthorized.',
      );
    } else {
      fail('use --template, or --manifest <external-path> --expected-commit <exact-sha>');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Invalid pilot record');
    process.exitCode = 1;
  }
}
