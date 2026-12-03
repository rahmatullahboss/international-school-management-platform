import { Client, Pool } from 'pg';

export interface HttpDatabase {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<Row[]>;
}

interface HttpQueryFunction {
  query(statement: string, parameters?: readonly unknown[]): Promise<Record<string, unknown>[]>;
}

export type HttpQueryFactory = (connectionString: string) => HttpQueryFunction;

export interface TransactionClient {
  query(statement: string, parameters?: readonly unknown[]): Promise<{ rows: unknown[] }>;
  release(): void;
}

export interface TransactionPool {
  connect(): Promise<TransactionClient>;
  end(): Promise<void>;
}

export type TransactionPoolFactory = (connectionString: string) => TransactionPool;

function defaultHttpFactory(connectionString: string): HttpQueryFunction {
  return {
    async query(statement, parameters = []) {
      // Hyperdrive pools origin connections. Never keep a socket across Worker requests.
      const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
      try {
        await client.connect();
        const result = await client.query<Record<string, unknown>>(statement, [...parameters]);
        return result.rows;
      } finally {
        await client.end();
      }
    },
  };
}

function defaultPoolFactory(connectionString: string): TransactionPool {
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  return {
    async connect() {
      const client = await pool.connect();
      return {
        query: (statement, parameters = []) => client.query(statement, [...parameters]),
        release: () => client.release(),
      };
    },
    end: () => pool.end(),
  };
}

/** Historical API name retained for existing application call sites; transport is standard PostgreSQL. */
export function createHttpDatabase(
  connectionString: string,
  factory: HttpQueryFactory = defaultHttpFactory,
): HttpDatabase {
  const sql = factory(connectionString);
  return {
    query: async <Row extends Record<string, unknown>>(
      statement: string,
      parameters: readonly unknown[] = [],
    ): Promise<Row[]> => sql.query(statement, parameters).then((rows) => rows as Row[]),
  };
}

/** Historical API name retained for compatibility; uses one PostgreSQL connection per transaction. */
export async function withWebSocketTransaction<Result>(
  connectionString: string,
  operation: (client: TransactionClient) => Promise<Result>,
  poolFactory: TransactionPoolFactory = defaultPoolFactory,
): Promise<Result> {
  const pool = poolFactory(connectionString);
  let client: TransactionClient | undefined;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK');
    }
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}

export const createPostgresDatabase = createHttpDatabase;
export const withPostgresTransaction = withWebSocketTransaction;
export type PostgresDatabase = HttpDatabase;
