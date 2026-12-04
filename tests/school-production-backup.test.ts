import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import {
  authenticateEncryptedFile,
  encryptStreamToFile,
  exportEncryptedBackup,
  inspectBackupConfiguration,
} from '../scripts/school-production-backup.mjs';

const directories: string[] = [];
function temporaryDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'school-backup-unit-'));
  directories.push(path);
  return path;
}
function files(overrides: Record<string, string> = {}) {
  const dir = temporaryDirectory();
  const serviceFile = join(dir, 'service.conf');
  const keyFile = join(dir, 'key.bin');
  const caFile = join(dir, 'ca.crt');
  const pgpassFile = join(dir, 'pg.pass');
  writeFileSync(
    serviceFile,
    `[school_management_production]
host=db.fzwvenbipiaqgexkpuhb.supabase.co
port=5432
dbname=postgres
user=school_backup_readonly
passfile=/run/secrets/pg.pass
sslmode=verify-full
sslrootcert=/run/secrets/school-ca.crt
`,
    { mode: 0o600 },
  );
  writeFileSync(keyFile, new Uint8Array(32).fill(0x7e), { mode: 0o600 });
  writeFileSync(caFile, 'LOCAL_TEST_ONLY', { mode: 0o600 });
  writeFileSync(pgpassFile, 'LOCAL_TEST_ONLY', { mode: 0o600 });
  return {
    serviceFile,
    keyFile,
    caFile,
    env: {
      SCHOOL_BACKUP_SERVICE_FILE: serviceFile,
      SCHOOL_BACKUP_KEY_FILE: keyFile,
      SCHOOL_BACKUP_CA_FILE: caFile,
      SCHOOL_BACKUP_PGPASS_FILE: pgpassFile,
      SCHOOL_BACKUP_BUCKET: 'school-management-private-backups',
      ...overrides,
    },
  };
}
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('production database backup guardrails', () => {
  it('requires the fixed project host, TLS verification and a private key and service', () => {
    const { env } = files();
    expect(inspectBackupConfiguration(env).bucket).toBe('school-management-private-backups');
    expect(() =>
      inspectBackupConfiguration({ ...env, SCHOOL_BACKUP_BUCKET: 'public-assets' }),
    ).toThrow();
    expect(() =>
      inspectBackupConfiguration({ ...env, SCHOOL_BACKUP_BUCKET: 'school-public-assets' }),
    ).toThrow();
    expect(() =>
      inspectBackupConfiguration({
        ...env,
        SCHOOL_BACKUP_BUCKET: 'school-management-private-backups-copy',
      }),
    ).toThrow();
  });

  it('rejects world-readable credential files and non-32-byte encryption keys', () => {
    const { env, serviceFile, keyFile } = files();
    chmodSync(serviceFile, 0o644);
    expect(() => inspectBackupConfiguration(env)).toThrow();
    chmodSync(serviceFile, 0o600);
    writeFileSync(keyFile, new Uint8Array(16), { mode: 0o600 });
    expect(() => inspectBackupConfiguration(env)).toThrow();
  });

  it('rejects attempts to send a backup to another database or weak TLS mode', () => {
    const { env, serviceFile } = files();
    let service = readFileSync(serviceFile, 'utf8');
    writeFileSync(
      serviceFile,
      service.replace('db.fzwvenbipiaqgexkpuhb.supabase.co', 'db.attacker.example'),
      { mode: 0o600 },
    );
    expect(() => inspectBackupConfiguration(env)).toThrow();
    service = service.replace('sslmode=verify-full', 'sslmode=require');
    writeFileSync(serviceFile, service, { mode: 0o600 });
    expect(() => inspectBackupConfiguration(env)).toThrow();
  });

  it('never uploads a database-only generation when the role inventory export fails', async () => {
    const { env } = files();
    const config = inspectBackupConfiguration(env);
    const transfers: string[] = [];
    await expect(
      exportEncryptedBackup(config, {
        exportArchive: (file: string, key: Uint8Array, _config: unknown, roles: boolean) => {
          void _config;
          if (roles) return Promise.reject(new Error('roles unavailable'));
          return encryptStreamToFile(Readable.from(['synthetic-database']), key, file);
        },
        transferArchive: (_bucket: string, remote: string) => {
          void _bucket;
          transfers.push(remote);
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow('roles unavailable');
    expect(transfers).toEqual([]);
  });

  it('marks independently retrieved synthetic paired archives as unverified production recovery', async () => {
    const { env } = files();
    const config = inspectBackupConfiguration(env);
    const objects = new Map<string, Uint8Array>();
    const uploaded: string[] = [];
    const receipt = await exportEncryptedBackup(config, {
      exportArchive: (file: string, key: Uint8Array, _config: unknown, roles: boolean) => {
        void _config;
        return encryptStreamToFile(
          Readable.from([roles ? 'synthetic-roles' : 'synthetic-database']),
          key,
          file,
        );
      },
      transferArchive: (_bucket: string, remote: string, file: string, direction: string) => {
        void _bucket;
        if (direction === 'upload') {
          objects.set(remote, readFileSync(file));
          uploaded.push(remote);
        } else {
          const object = objects.get(remote);
          if (!object) throw Error('missing synthetic R2 object');
          writeFileSync(file, object, { mode: 0o600 });
        }
        return Promise.resolve();
      },
    });
    expect(uploaded).toHaveLength(2);
    expect(receipt.objects).toHaveLength(2);
    expect(
      receipt.objects.every(
        (object: { retrievedAndAuthenticated: boolean }) => object.retrievedAndAuthenticated,
      ),
    ).toBe(true);
    expect(receipt.independentDatabaseRestore).toBe('NOT_VERIFIED');
    expect(receipt.productionAdmission).toBe('NOT_VERIFIED');
  });

  it('roundtrips large streaming ciphertext without retaining plaintext on disk', async () => {
    const dir = temporaryDirectory();
    const encrypted = join(dir, 'dump.aesgcm');
    const key = new Uint8Array(32).fill(0x5a);
    const payload = new Uint8Array(1024 * 1024).fill(0x41);
    const written = await encryptStreamToFile(Readable.from([payload]), key, encrypted);
    const recovered = await authenticateEncryptedFile(encrypted, key);
    expect(written.bytes).toBeGreaterThan(payload.length);
    expect(recovered.plaintextBytes).toBe(payload.length);
    expect(recovered.plaintextSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(readFileSync(encrypted).includes(payload.subarray(0, 256))).toBe(false);
  });

  it('detects encrypted backup corruption before a remote retrieval is admitted', async () => {
    const dir = temporaryDirectory();
    const encrypted = join(dir, 'tampered.aesgcm');
    const key = new Uint8Array(32).fill(0x5a);
    await encryptStreamToFile(Readable.from(['synthetic-test-payload']), key, encrypted);
    const data = readFileSync(encrypted);
    data[data.length - 17] ^= 1;
    writeFileSync(encrypted, data, { mode: 0o600 });
    await expect(authenticateEncryptedFile(encrypted, key)).rejects.toThrow();
  });

  it('rejects a wrong decryption key even if the encrypted artifact has not changed', async () => {
    const dir = temporaryDirectory();
    const encrypted = join(dir, 'wrong-key.aesgcm');
    await encryptStreamToFile(
      Readable.from(['synthetic-test-payload']),
      new Uint8Array(32).fill(0x31),
      encrypted,
    );
    await expect(
      authenticateEncryptedFile(encrypted, new Uint8Array(32).fill(0x32)),
    ).rejects.toThrow();
  });
});
