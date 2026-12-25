import {
  Pool,
  type PoolClient,
  type PoolConfig,
  type QueryResult,
  type QueryResultRow,
} from 'pg';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { DatabaseNotConfiguredError } from './errors';

export interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<T>>;
}

let pool: Pool | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(env.DATABASE_URL);
}

export function resolveDatabaseSslConfig(
  databaseUrl: string,
  sslMode: 'auto' | 'true' | 'false',
): PoolConfig['ssl'] {
  if (sslMode === 'false') {
    return false;
  }

  if (sslMode === 'true') {
    return { rejectUnauthorized: false };
  }

  try {
    const parsed = new URL(databaseUrl);
    const hostname = parsed.hostname.toLowerCase();
    const isLocalHost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1';

    return isLocalHost ? false : { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

export function createDbPoolConfig(): PoolConfig {
  if (!env.DATABASE_URL) {
    throw new DatabaseNotConfiguredError();
  }

  return {
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: resolveDatabaseSslConfig(env.DATABASE_URL, env.DATABASE_SSL),
  };
}

/**
 * Returns the singleton PostgreSQL connection pool.
 * Throws explicitly if `DATABASE_URL` is not configured — never falls back to fake storage.
 */
export function getDbPool(): Pool {
  if (!env.DATABASE_URL) {
    throw new DatabaseNotConfiguredError();
  }

  if (!pool) {
    pool = new Pool(createDbPoolConfig());
    pool.on('error', (err) => {
      logger.error({ err: err.message }, 'Unexpected PostgreSQL pool error');
    });
  }

  return pool;
}

export async function withTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
  existingPool?: Pool,
): Promise<T> {
  const activePool = existingPool ?? getDbPool();
  const client = await activePool.connect();

  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error(
        { err: rollbackErr instanceof Error ? rollbackErr.message : rollbackErr },
        'Failed to rollback PostgreSQL transaction',
      );
    }
    throw err;
  } finally {
    client.release();
  }
}

export interface DatabaseConnectionStatus {
  configured: boolean;
  connected: boolean;
  error?: string;
}

export async function checkDatabaseConnection(): Promise<DatabaseConnectionStatus> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      connected: false,
      error: 'DATABASE_URL is not configured',
    };
  }

  try {
    await getDbPool().query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'Database connection check failed',
    };
  }
}

export async function closeDbPool(): Promise<void> {
  if (pool) {
    const activePool = pool;
    pool = null;
    await activePool.end();
  }
}
