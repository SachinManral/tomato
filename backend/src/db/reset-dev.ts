import type { Pool } from 'pg';
import { loadEnvFromProcess, type Env } from '../config/env.js';
import { closePostgresPool, createPostgresPool } from '../plugins/postgres.js';
import { runMigrations } from './migrate.js';
import { assertValidSchemaName, MigrationError } from './migration-loader.js';

export function assertDevResetAllowed(
  env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL'>,
  rawEnv: Record<string, string | undefined>,
): void {
  if (env.NODE_ENV === 'production') {
    throw new MigrationError(
      'UNSAFE_RESET_BLOCKED',
      'Database reset is strictly forbidden when NODE_ENV=production',
    );
  }
  if (rawEnv['ALLOW_DEV_DB_RESET'] !== 'true') {
    throw new MigrationError(
      'UNSAFE_RESET_BLOCKED',
      'Database reset requires explicit ALLOW_DEV_DB_RESET=true',
    );
  }

  const parsedUrl = new URL(env.DATABASE_URL);
  const localHosts = new Set(['localhost', '127.0.0.1', 'postgres']);
  if (!localHosts.has(parsedUrl.hostname)) {
    throw new MigrationError(
      'UNSAFE_RESET_BLOCKED',
      `Database reset blocked for non-local host "${parsedUrl.hostname}"`,
    );
  }
}

export async function resetDevDatabase(
  pool: Pick<Pool, 'connect' | 'query'>,
  schema = 'public',
): Promise<void> {
  const safeSchema = assertValidSchemaName(schema);
  await pool.query(`DROP SCHEMA IF EXISTS "${safeSchema}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${safeSchema}"`);
  await runMigrations({ pool, schema: safeSchema });
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('reset-dev.ts') || process.argv[1].endsWith('reset-dev.js'));

if (isMainModule) {
  let pool: Pool | undefined;
  try {
    const env = await loadEnvFromProcess();
    assertDevResetAllowed(env, process.env);
    pool = createPostgresPool(env);
    await resetDevDatabase(pool);
    process.stdout.write('Development database reset and migrations re-applied.\n');
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Database reset failed');
    process.exitCode = 1;
  } finally {
    if (pool) {
      await closePostgresPool(pool);
    }
  }
}
