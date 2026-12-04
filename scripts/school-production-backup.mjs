#!/usr/bin/env node
// Fail-closed operator-only PostgreSQL backup. Never writes unencrypted database data to disk.
// This script DOES NOT authorize migrations, deployment or production release.
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  lstatSync,
  readFileSync,
  promises as fs,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('OZZYL_SCHOOL_BACKUP_AES256GCM_V1\n');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HOST = 'db.fzwvenbipiaqgexkpuhb.supabase.co';
const SERVICE = 'school_management_production';
const IMAGE = 'postgres:17';
const EXPECTED_DB = 'postgres';
const PRIVATE_BACKUP_BUCKET = 'school-management-private-backups';
const RELEASE_STATUS = 'NOT_VERIFIED';

function requireRegularPrivate(path, name) {
  if (!path || !path.startsWith('/')) throw Error(name + ' must be an absolute private path');
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    (stat.mode & 0o077) !== 0 ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())
  ) {
    throw Error(name + ' must be a regular owner-only file (no symlink)');
  }
  return resolve(path);
}

function fail(message) {
  throw Error('School production backup: ' + message);
}

function parseService(contents) {
  const blocks = contents.split(/^\s*\[([^\]]+)\]\s*$/m);
  const index = blocks.findIndex((part) => part.trim() === SERVICE);
  if (index < 1) fail('required named PostgreSQL service is missing');
  const body = blocks[index + 1] ?? '';
  const properties = {};
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) properties[match[1]] = match[2];
  }
  if (
    properties.host !== HOST ||
    properties.dbname !== EXPECTED_DB ||
    properties.sslmode !== 'verify-full' ||
    properties.sslrootcert !== '/run/secrets/school-ca.crt' ||
    properties.port !== '5432' ||
    !properties.user ||
    properties.passfile !== '/run/secrets/pg.pass' ||
    properties.password
  ) {
    fail('service host/dbname/port/TLS/credential configuration does not match production');
  }
  return true;
}

export function inspectBackupConfiguration(env = process.env) {
  const serviceFile = requireRegularPrivate(
    env.SCHOOL_BACKUP_SERVICE_FILE,
    'SCHOOL_BACKUP_SERVICE_FILE',
  );
  const keyFile = requireRegularPrivate(env.SCHOOL_BACKUP_KEY_FILE, 'SCHOOL_BACKUP_KEY_FILE');
  const caFile = requireRegularPrivate(env.SCHOOL_BACKUP_CA_FILE, 'SCHOOL_BACKUP_CA_FILE');
  const pgpassFile = requireRegularPrivate(
    env.SCHOOL_BACKUP_PGPASS_FILE,
    'SCHOOL_BACKUP_PGPASS_FILE',
  );
  parseService(readFileSync(serviceFile, 'utf8'));
  const key = readFileSync(keyFile);
  if (key.length !== 32) fail('encryption key must contain exactly 32 random binary bytes');
  key.fill(0);
  if (env.SCHOOL_BACKUP_BUCKET !== PRIVATE_BACKUP_BUCKET) {
    fail('the exact approved private school backup R2 bucket is required');
  }
  return { serviceFile, keyFile, caFile, pgpassFile, bucket: env.SCHOOL_BACKUP_BUCKET };
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function encryptStreamToFile(source, key, file) {
  if (!(key instanceof Uint8Array) || key.length !== 32) fail('expected a 32-byte encryption key');
  const nonce = randomBytes(IV_BYTES);
  const out = await fs.open(file, 'wx', 0o600);
  try {
    await out.writeFile(Buffer.concat([MAGIC, nonce]));
  } finally {
    await out.close();
  }
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  await pipeline(source, cipher, createWriteStream(file, { flags: 'a', mode: 0o600 }));
  await fs.appendFile(file, cipher.getAuthTag());
  const stat = await fs.stat(file);
  if (stat.size <= MAGIC.length + IV_BYTES + TAG_BYTES) fail('empty encrypted backup');
  return { sha256: await sha256(file), bytes: stat.size };
}

export async function authenticateEncryptedFile(file, key) {
  if (!(key instanceof Uint8Array) || key.length !== 32) fail('expected a 32-byte encryption key');
  const fd = await fs.open(file, 'r');
  let nonce;
  let tag;
  let size;
  try {
    const stat = await fd.stat();
    size = stat.size;
    if (size <= MAGIC.length + IV_BYTES + TAG_BYTES) fail('encrypted archive too short');
    const header = Buffer.alloc(MAGIC.length + IV_BYTES);
    const trailer = Buffer.alloc(TAG_BYTES);
    if (
      (await fd.read(header, 0, header.length, 0)).bytesRead !== header.length ||
      (await fd.read(trailer, 0, TAG_BYTES, size - TAG_BYTES)).bytesRead !== TAG_BYTES ||
      !header.subarray(0, MAGIC.length).equals(MAGIC)
    ) {
      fail('encrypted archive header or authentication tag missing');
    }
    nonce = header.subarray(MAGIC.length);
    tag = trailer;
  } finally {
    await fd.close();
  }
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  const digest = createHash('sha256');
  let bytes = 0;
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      bytes += chunk.length;
      digest.update(chunk);
      callback();
    },
  });
  await pipeline(
    createReadStream(file, {
      start: MAGIC.length + IV_BYTES,
      end: size - TAG_BYTES - 1,
    }),
    decipher,
    sink,
  );
  return { plaintextSha256: digest.digest('hex'), plaintextBytes: bytes };
}

function runChild(binary, args, { stdin, timeout = 120000 } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(binary, args, {
      stdio: [stdin ? 'pipe' : 'ignore', 'ignore', 'ignore'],
      env: { ...process.env },
    });
    let expired = false;
    const watchdog = setTimeout(() => {
      expired = true;
      child.kill('SIGKILL');
    }, timeout);
    child.once('error', () => {
      clearTimeout(watchdog);
      reject(Error('required operator tool failed to start: ' + binary));
    });
    child.once('close', (code) => {
      clearTimeout(watchdog);
      if (code !== 0 || expired) {
        reject(Error(binary + ' failed; inspect local operator logs without exposing credentials'));
      } else resolveRun();
    });
    if (stdin) stdin.pipe(child.stdin);
  });
}

async function dockerExport(outFile, key, config, roleDump) {
  const args = [
    'run',
    '--rm',
    '--network',
    'bridge',
    '--mount',
    'type=bind,source=' + config.serviceFile + ',target=/run/secrets/school.pg_service,readonly',
    '--mount',
    'type=bind,source=' + config.caFile + ',target=/run/secrets/school-ca.crt,readonly',
    '--mount',
    'type=bind,source=' + config.pgpassFile + ',target=/run/secrets/pg.pass,readonly',
    '-e',
    'PGSERVICEFILE=/run/secrets/school.pg_service',
    '-e',
    'PGSERVICE=' + SERVICE,
    '-e',
    'PGOPTIONS=-c default_transaction_read_only=on',
    IMAGE,
    roleDump ? 'pg_dumpall' : 'pg_dump',
    ...(roleDump
      ? ['--roles-only', '--no-role-passwords', '--dbname=service=' + SERVICE]
      : ['--format=custom', '--no-owner', '--dbname=service=' + SERVICE]),
  ];
  const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'ignore'] });
  const code = new Promise((done, reject) => {
    child.once('error', () => reject(Error('Docker PostgreSQL client failed to start')));
    child.once('close', (status) =>
      status === 0 ? done() : reject(Error('PostgreSQL export failed; no archive admitted')),
    );
  });
  try {
    const [result] = await Promise.all([encryptStreamToFile(child.stdout, key, outFile), code]);
    return result;
  } catch {
    child.kill('SIGKILL');
    await fs.rm(outFile, { force: true });
    throw Error('Secure export failed; encrypted partial archive discarded');
  }
}

async function transferR2(bucket, key, file, direction) {
  const object = bucket + '/' + key;
  const args = [
    '--no-install',
    'wrangler',
    'r2',
    'object',
    direction === 'upload' ? 'put' : 'get',
    object,
    '--file',
    file,
    '--remote',
  ];
  await runChild('npx', args, { timeout: 180000 });
}

export async function checkEncryptedOffsiteTransport() {
  const bucket = PRIVATE_BACKUP_BUCKET;
  const temporary = await fs.mkdtemp(join(tmpdir(), 'school-r2-transport-'));
  await fs.chmod(temporary, 0o700);
  const key = randomBytes(32);
  const object = 'synthetic-check/' + randomUUID() + '/encrypted.aesgcm';
  const input = join(temporary, 'encrypted.aesgcm');
  const output = join(temporary, 'retrieved.aesgcm');
  let uploaded = false;
  try {
    const sample = randomBytes(2048);
    const encrypted = await encryptStreamToFile(Readable.from([sample]), key, input);
    await transferR2(bucket, object, input, 'upload');
    uploaded = true;
    await transferR2(bucket, object, output, 'download');
    const integrity = await authenticateEncryptedFile(output, key);
    if (
      (await sha256(output)) !== encrypted.sha256 ||
      integrity.plaintextSha256 !== createHash('sha256').update(sample).digest('hex')
    ) {
      fail('private R2 synthetic encrypted round-trip failed integrity verification');
    }
    return {
      privateEncryptedOffsiteTransport: 'PASS',
      objectType: 'SYNTHETIC_TEST_ONLY',
      realDatabaseBackup: 'NOT_STARTED',
      productionAdmission: RELEASE_STATUS,
    };
  } finally {
    if (uploaded) {
      await runChild('npx', [
        '--no-install',
        'wrangler',
        'r2',
        'object',
        'delete',
        bucket + '/' + object,
        '--remote',
      ]);
    }
    key.fill(0);
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function exportEncryptedBackup(
  config,
  { exportArchive = dockerExport, transferArchive = transferR2 } = {},
) {
  const temporary = await fs.mkdtemp(join(tmpdir(), 'school-prod-backup-'));
  await fs.chmod(temporary, 0o700);
  const key = readFileSync(config.keyFile);
  const generation = new Date().toISOString().replace(/[-:.TZ]/g, '') + '-' + randomUUID();
  const remotePrefix = 'pg17/' + generation;
  const summary = [];
  try {
    // Fail closed on either dump failure *before any remote upload*.
    // This prevents publishing a database-only generation if role/global export fails.
    const prepared = [];
    for (const [filename, roles] of [
      ['database.pgcustom.aesgcm', false],
      ['roles.sql.aesgcm', true],
    ]) {
      const local = join(temporary, filename);
      const remote = remotePrefix + '/' + filename;
      const exported = await exportArchive(local, key, config, roles);
      const authenticated = await authenticateEncryptedFile(local, key);
      if (exported.sha256 !== (await sha256(local)) || authenticated.plaintextBytes === 0) {
        fail('an encrypted source archive failed local integrity verification');
      }
      prepared.push({ filename, local, remote, exported, authenticated });
    }
    for (const { filename, local, remote, exported, authenticated: before } of prepared) {
      const copied = join(temporary, filename + '.retrieved');
      await transferArchive(config.bucket, remote, local, 'upload');
      await transferArchive(config.bucket, remote, copied, 'download');
      const remoteHash = await sha256(copied);
      const authenticated = await authenticateEncryptedFile(copied, key);
      if (
        remoteHash !== exported.sha256 ||
        authenticated.plaintextSha256 !== before.plaintextSha256 ||
        authenticated.plaintextBytes !== before.plaintextBytes
      ) {
        fail('independent offsite retrieval or authenticated ciphertext integrity mismatch');
      }
      summary.push({
        object: remote,
        encryptedSha256: remoteHash,
        encryptedBytes: exported.bytes,
        retrievedAndAuthenticated: true,
      });
    }
    return {
      schemaVersion: 1,
      projectRef: 'fzwvenbipiaqgexkpuhb',
      generation,
      bucket: config.bucket,
      objects: summary,
      // An authenticated retrieval is not the same as a restored, usable database.
      independentDatabaseRestore: 'NOT_VERIFIED',
      productionAdmission: RELEASE_STATUS,
    };
  } finally {
    key.fill(0);
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

async function main() {
  const mode = process.argv[2] ?? 'preflight';
  if (!['preflight', 'export', 'check-r2'].includes(mode)) {
    fail('mode must be preflight, export or check-r2');
  }
  if (mode === 'check-r2') {
    console.log(JSON.stringify(await checkEncryptedOffsiteTransport()));
    return;
  }
  const config = inspectBackupConfiguration();
  if (mode === 'preflight') {
    console.log(
      JSON.stringify({
        configurationPresent: true,
        configuredSourceIdentityMatchesExpected: true,
        liveSourceConnectionVerified: false,
        encryptedBackupRun: 'NOT_STARTED',
        productionAdmission: RELEASE_STATUS,
      }),
    );
    return;
  }
  const receipt = await exportEncryptedBackup(config);
  console.log(JSON.stringify(receipt, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    // Never print source exception detail or data-provider response bodies.
    console.error(
      'School backup blocked: operator credential, TLS, archive or R2 verification failed.',
    );
    process.exitCode = 1;
  }
}
