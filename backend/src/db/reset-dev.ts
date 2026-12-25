import type { Pool } from 'pg';
import { loadEnvFromProcess, type Env } from '../config/env.js';
import { closePostgresPool, createPostgresPool } from '../plugins/postgres.js';
import { runMigrations } from './migrate.js';
import { assertValidSchemaName, MigrationError } from './migration-loader.js';

const ALLOWED_DEV_RESET_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'postgres']);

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

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(env.DATABASE_URL);
  } catch {
    throw new MigrationError(
      'UNSAFE_RESET_BLOCKED',
      'Database reset blocked due to invalid DATABASE_URL',
    );
  }

  const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!ALLOWED_DEV_RESET_HOSTS.has(hostname)) {
    throw new MigrationError(
      'UNSAFE_RESET_BLOCKED',
      `Database reset blocked for non-local host "${hostname}"`,
    );
  }
}

export interface ResetDevDatabaseOptions {
  pool: Pick<Pool, 'connect' | 'query'>;
  env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL'>;
  rawEnv?: Record<string, string | undefined>;
  schema?: string;
}

export async function resetDevDatabase(options: ResetDevDatabaseOptions): Promise<void> {
  assertDevResetAllowed(options.env, options.rawEnv ?? process.env);
  const safeSchema = assertValidSchemaName(options.schema ?? 'public');
  await options.pool.query(`DROP SCHEMA IF EXISTS "${safeSchema}" CASCADE`);
  await options.pool.query(`CREATE SCHEMA "${safeSchema}"`);
  await runMigrations({ pool: options.pool, schema: safeSchema });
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
    await resetDevDatabase({ pool, env, rawEnv: process.env });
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
