import { afterEach, describe, expect, it, vi } from 'vitest';
const pg = vi.hoisted(() => ({
  connect: vi.fn<() => Promise<void>>(),
  query: vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>>(),
  end: vi.fn<() => Promise<void>>(),
  release: vi.fn<() => void>(),
  poolConnect: vi.fn<() => Promise<unknown>>(),
  poolEnd: vi.fn<() => Promise<void>>(),
  clientOptions: vi.fn<(options: unknown) => void>(),
  poolOptions: vi.fn<(options: unknown) => void>(),
}));
vi.mock('pg', () => ({
  Client: class {
    constructor(options: unknown) {
      pg.clientOptions(options);
    }
    connect = pg.connect;
    query = pg.query;
    end = pg.end;
  },
  Pool: class {
    constructor(options: unknown) {
      pg.poolOptions(options);
    }
    connect = pg.poolConnect;
    end = pg.poolEnd;
  },
}));
import { createPostgresDatabase, withPostgresTransaction } from './connection.js';
const url = 'postgres://runtime:fixture@postgres.invalid/database';
afterEach(() => vi.resetAllMocks());
describe('standard PostgreSQL client lifecycle', () => {
  it('opens a request-scoped connection, sends bound parameters, and closes it', async () => {
    pg.connect.mockResolvedValue(undefined);
    pg.query.mockResolvedValue({ rows: [{ value: 'safe' }] });
    pg.end.mockResolvedValue(undefined);
    const db = createPostgresDatabase(url);
    expect(pg.clientOptions).not.toHaveBeenCalled();
    await expect(db.query('SELECT $1::text', ['safe'])).resolves.toEqual([{ value: 'safe' }]);
    expect(pg.clientOptions).toHaveBeenCalledWith({
      connectionString: url,
      connectionTimeoutMillis: 10_000,
    });
    expect(pg.query).toHaveBeenCalledWith('SELECT $1::text', ['safe']);
    expect(pg.end).toHaveBeenCalledOnce();
  });
  it('closes the connection after query or connect failure', async () => {
    pg.connect.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('connect denied'));
    pg.query.mockRejectedValueOnce(new Error('query denied'));
    pg.end.mockResolvedValue(undefined);
    const db = createPostgresDatabase(url);
    await expect(db.query('SELECT 1')).rejects.toThrow('query denied');
    await expect(db.query('SELECT 1')).rejects.toThrow('connect denied');
    expect(pg.query).toHaveBeenCalledOnce();
    expect(pg.end).toHaveBeenCalledTimes(2);
  });
  it('uses one pool connection for a transaction and closes all resources', async () => {
    pg.poolConnect.mockResolvedValue({ query: pg.query, release: pg.release });
    pg.query.mockResolvedValue({ rows: [] });
    pg.poolEnd.mockResolvedValue(undefined);
    await expect(
      withPostgresTransaction(url, async (client) => {
        await client.query('SELECT $1', [42]);
        return 'ok';
      }),
    ).resolves.toBe('ok');
    expect(pg.poolOptions).toHaveBeenCalledWith({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: 10_000,
    });
    expect(pg.query.mock.calls).toEqual([
      ['BEGIN', []],
      ['SELECT $1', [42]],
      ['COMMIT', []],
    ]);
    expect(pg.release).toHaveBeenCalledOnce();
    expect(pg.poolEnd).toHaveBeenCalledOnce();
  });
});
