import { describe, expect, it } from 'vitest';
import { resolveDatabaseTransport } from './database-transport.js';

const old = {
  DATABASE_URL: 'postgres://old.invalid/old',
  RUNTIME_PROJECTION_DATABASE_URL: 'postgres://old.invalid/projection',
};
const runtime = { connectionString: 'postgres://runtime:fixture@hyperdrive.invalid/postgres' };
const projection = {
  connectionString: 'postgres://projection:fixture@hyperdrive.invalid/postgres',
};

describe('provider-independent database transport', () => {
  it('uses separate runtime and projection Hyperdrive bindings', () => {
    const env = {
      ...old,
      DATABASE_TRANSPORT: 'hyperdrive',
      DATABASE_HYPERDRIVE: runtime,
      PROJECTION_HYPERDRIVE: projection,
      APP_ENV: 'production',
    };
    const resolved = resolveDatabaseTransport(env);
    expect(resolved.DATABASE_URL).toBe(runtime.connectionString);
    expect(resolved.RUNTIME_PROJECTION_DATABASE_URL).toBe(projection.connectionString);
    expect(resolved.APP_ENV).toBe('production');
    expect(env.DATABASE_URL).toBe(old.DATABASE_URL);
  });
  it('fails closed when a binding is missing, malformed or identical', () => {
    const missing = resolveDatabaseTransport({ ...old, DATABASE_TRANSPORT: 'hyperdrive' });
    expect(missing.DATABASE_URL).toBe('');
    expect(missing.RUNTIME_PROJECTION_DATABASE_URL).toBe('');
    const duplicate = resolveDatabaseTransport({
      ...old,
      DATABASE_TRANSPORT: 'hyperdrive',
      DATABASE_HYPERDRIVE: runtime,
      PROJECTION_HYPERDRIVE: runtime,
    });
    expect(duplicate.RUNTIME_PROJECTION_DATABASE_URL).toBe('');
    for (const invalid of [
      null,
      {},
      { connectionString: '' },
      { connectionString: 'https://invalid.test' },
      { connectionString: 'not-a-url' },
    ]) {
      expect(
        resolveDatabaseTransport({
          ...old,
          DATABASE_TRANSPORT: 'hyperdrive',
          DATABASE_HYPERDRIVE: invalid,
        }).DATABASE_URL,
      ).toBe('');
    }
  });
  it('retains explicit direct configuration for isolated local tests and refuses unknown transport', () => {
    expect(resolveDatabaseTransport(old)).toBe(old);
    expect(resolveDatabaseTransport({ ...old, DATABASE_TRANSPORT: 'direct' }).DATABASE_URL).toBe(
      old.DATABASE_URL,
    );
    expect(resolveDatabaseTransport({ ...old, DATABASE_TRANSPORT: 'unknown' }).DATABASE_URL).toBe(
      '',
    );
  });
});
