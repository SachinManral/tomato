import { Pool, type PoolClient } from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import type { Env } from '../config/env.js';
import { withTimeout } from '../common/utils/timeout.js';

export interface DependencyCheckResult {
  ok: boolean;
  error?: string;
}

export type DependencyProbe = () => Promise<DependencyCheckResult>;

export function createPostgresPool(
  env: Pick<Env, 'DATABASE_URL' | 'DB_POOL_MAX' | 'DB_IDLE_TIMEOUT_MS' | 'DB_CONNECT_TIMEOUT_MS'>,
  logger?: FastifyBaseLogger,
): Pool {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS,
  });

  pool.on('error', (err) => {
    if (logger) {
      logger.error(
        { err: { name: err.name, message: err.message } },
        'Unexpected PostgreSQL pool error',
      );
    }
  });

  return pool;
}

export async function checkPostgresReadiness(
  pool: Pick<Pool, 'query'>,
  timeoutMs: number,
): Promise<DependencyCheckResult> {
  try {
    await withTimeout(pool.query('SELECT 1'), timeoutMs, 'PostgreSQL readiness check timed out');
    return { ok: true };
  } catch {
    return { ok: false, error: 'PostgreSQL unavailable' };
  }
}

export async function closePostgresPool(pool: Pick<Pool, 'end'>): Promise<void> {
  await pool.end();
}

export async function withTransaction<T>(
  pool: Pick<Pool, 'connect'>,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if the connection was already lost.
    }
    throw err;
  } finally {
    client.release();
  }
}
