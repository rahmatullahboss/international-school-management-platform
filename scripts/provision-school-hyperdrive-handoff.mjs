#!/usr/bin/env node
// Generates a short-lived GPG recipient and creates Hyperdrive configurations
// from encrypted database credentials. Never prints decrypted credentials or
// writes them into repository files. The private key lives in a 0700 temp dir.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';

const prefix = 'school-hyperdrive-handoff-';
const [mode, handoff, purpose, ciphertext] = process.argv.slice(2);
const publicKeyLabel = 'School Hyperdrive Handoff <school-hyperdrive@localhost>';
const safeHost = 'db.fzwvenbipiaqgexkpuhb.supabase.co';
const purposes = {
  runtime: { name: 'school-management-supabase-runtime', user: 'app_production_runtime_login' },
  projection: {
    name: 'school-management-supabase-projection',
    user: 'app_projection_worker_login',
  },
};
function invoke(command, args, input) {
  const result = spawnSync(command, args, { input, maxBuffer: 1024 * 1024, encoding: 'utf8' });
  if (result.error) throw new Error(command + ' failed to start');
  return result;
}
function privateDirectory(name) {
  if (!name || !name.startsWith(prefix) || basename(name) !== name || !/^[a-zA-Z0-9-]+$/.test(name))
    throw Error('Invalid ephemeral handoff ID');
  const dir = join(realpathSync(tmpdir()), name);
  if (realpathSync(dir) !== dir || (statSync(dir).mode & 0o077) !== 0)
    throw Error('Handoff directory is not private');
  return dir;
}
function gpg(dir, args, input) {
  return invoke('gpg', ['--homedir', dir, '--batch', '--no-tty', ...args], input);
}
if (mode === 'prepare') {
  const dir = mkdtempSync(join(tmpdir(), prefix), { encoding: 'utf8' });
  const key = gpg(
    dir,
    ['--generate-key'],
    '%no-protection\nKey-Type: RSA\nKey-Length: 3072\nKey-Usage: cert\nSubkey-Type: RSA\nSubkey-Length: 3072\nSubkey-Usage: encrypt\nName-Real: School Hyperdrive Handoff\nName-Email: school-hyperdrive@localhost\nExpire-Date: 1d\n%commit\n',
  );
  if (key.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw Error('Ephemeral GPG key generation failed');
  }
  const exported = spawnSync('gpg', ['--homedir', dir, '--batch', '--export', publicKeyLabel]);
  if (exported.status !== 0 || !exported.stdout?.length) throw Error('Public key export failed');
  console.log(
    JSON.stringify({ handoff: basename(dir), publicKey: exported.stdout.toString('base64') }),
  );
} else if (mode === 'ca') {
  const dir = privateDirectory(handoff);
  const response = await fetch(
    'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt',
    { redirect: 'error' },
  );
  if (!response.ok) throw Error('Official Supabase root CA download failed');
  const bytes = await response.text();
  const cert = new X509Certificate(bytes);
  if (
    !cert.ca ||
    cert.fingerprint256 !==
      '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA' ||
    !cert.subject.includes('Supabase Root 2021 CA')
  )
    throw Error('Root CA identity mismatch');
  const file = join(dir, 'supabase-root-2021.crt');
  writeFileSync(file, bytes, { mode: 0o600 });
  const result = invoke('npx', [
    '--no-install',
    'wrangler',
    'cert',
    'upload',
    'certificate-authority',
    '--ca-cert',
    file,
    '--name',
    'school-management-supabase-root-2021',
  ]);
  if (result.status !== 0) throw Error('CA upload failed: ' + result.stderr.slice(-2000));
  console.log(result.stdout);
  console.log(
    JSON.stringify({
      subject: cert.subject,
      fingerprint256: cert.fingerprint256,
      validTo: cert.validTo,
    }),
  );
} else if (mode === 'public') {
  const dir = privateDirectory(handoff);
  const exported = spawnSync('gpg', ['--homedir', dir, '--batch', '--export', publicKeyLabel]);
  if (exported.status !== 0 || !exported.stdout?.length) throw Error('Public key export failed');
  console.log(
    JSON.stringify({ handoff: basename(dir), publicKey: exported.stdout.toString('base64') }),
  );
} else if (mode === 'probe' || mode === 'probe-pooler') {
  const dir = privateDirectory(handoff);
  const config = purposes[purpose];
  if (
    !config ||
    !ciphertext ||
    !/^[0-9a-f]+$/i.test(ciphertext) ||
    ciphertext.length > 10000 ||
    ciphertext.length % 2
  )
    throw Error('Invalid encrypted envelope');
  const decrypted = gpg(dir, ['--decrypt'], Buffer.from(ciphertext, 'hex'));
  if (decrypted.status !== 0 || !/^[0-9a-f]{64}$/.test(decrypted.stdout))
    throw Error('Credential decryption failed');
  const ca = readFileSync(join(dir, 'supabase-root-2021.crt'), 'utf8');
  const pooled = mode === 'probe-pooler';
  const client = new Client({
    host: pooled ? 'aws-0-ap-southeast-1.pooler.supabase.com' : safeHost,
    port: 5432,
    user: pooled ? config.user + '.fzwvenbipiaqgexkpuhb' : config.user,
    password: decrypted.stdout,
    database: 'postgres',
    ssl: { ca, rejectUnauthorized: true },
    connectionTimeoutMillis: 8000,
  });
  try {
    await client.connect();
    const readiness =
      purpose === 'runtime'
        ? 'platform.production_runtime_credential_ready()'
        : 'platform.projection_worker_credential_ready()';
    const result = await client.query(
      'select ' +
        readiness +
        ' as ready, current_user as role, (select ssl from pg_stat_ssl where pid=pg_backend_pid()) as tls',
    );
    console.log(JSON.stringify(result.rows[0]));
    if (result.rows[0]?.ready !== true || (!pooled && result.rows[0]?.tls !== true))
      process.exitCode = 1;
  } catch (e) {
    console.error(
      JSON.stringify({
        ready: false,
        code: typeof e?.code === 'string' ? e.code : 'CONNECTION_FAILED',
      }),
    );
    process.exitCode = 1;
  } finally {
    await client.end();
  }
} else if (mode === 'create') {
  const dir = privateDirectory(handoff);
  const config = purposes[purpose];
  if (
    !config ||
    !ciphertext ||
    !/^[0-9a-f]+$/i.test(ciphertext) ||
    ciphertext.length > 10000 ||
    ciphertext.length % 2
  )
    throw Error('Invalid encrypted envelope');
  const decrypted = gpg(dir, ['--decrypt'], Buffer.from(ciphertext, 'hex'));
  if (decrypted.status !== 0 || !/^[0-9a-f]{64}$/.test(decrypted.stdout))
    throw Error('Credential decryption failed');
  const password = decrypted.stdout;
  const result = invoke('npx', [
    '--no-install',
    'wrangler',
    'hyperdrive',
    'create',
    config.name,
    '--origin-host',
    safeHost,
    '--origin-port',
    '5432',
    '--origin-user',
    config.user,
    '--origin-password',
    password,
    '--database',
    'postgres',
    '--caching-disabled',
    '--origin-connection-limit',
    '5',
    '--sslmode',
    'verify-full',
    '--ca-certificate-id',
    'ec76c224-a8e1-44a7-8307-309f6fdae244',
  ]);
  const safe = (result.stdout + '\n' + result.stderr).replaceAll(password, '[REDACTED]');
  if (result.status !== 0) {
    const diagnostic = safe
      .split('\n')
      .filter(
        (line) =>
          /error|certificate|ssl|verify|invalid|failed|unable|connect|denied|authentication/i.test(
            line,
          ) && !/postgres(?:ql)?:\/\//i.test(line),
      )
      .slice(-12)
      .join('\n');
    console.error(diagnostic || 'Hyperdrive creation failed');
    process.exitCode = 1;
  } else {
    const id =
      safe.match(/["']?id["']?\s*[:=]\s*["']?([a-f0-9]{32})/i)?.[1] ??
      safe.match(/\b[a-f0-9]{32}\b/i)?.[0];
    if (!id) throw Error('Hyperdrive created; inspect list for exact ID without retrying');
    console.log(
      JSON.stringify({
        name: config.name,
        id,
        origin: safeHost,
        sslmode: 'verify-full',
        caching: false,
      }),
    );
  }
} else if (mode === 'cleanup') {
  const dir = privateDirectory(handoff);
  invoke('gpgconf', ['--homedir', dir, '--kill', 'gpg-agent']);
  rmSync(dir, { recursive: true, force: true });
  console.log('Ephemeral handoff key removed');
} else throw Error('Use prepare, create, or cleanup');
