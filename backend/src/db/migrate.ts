import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { loadEnvFromProcess } from '../config/env.js';
import { closePostgresPool, createPostgresPool } from '../plugins/postgres.js';
import {
  assertValidSchemaName,
  loadMigrations,
  MigrationError,
  type MigrationFile,
} from './migration-loader.js';

/**
 * Two-integer PostgreSQL advisory lock key (namespace + lock ID).
 * 1953459553 = ASCII 'toma' as signed 32-bit integer.
 */
export const MIGRATION_ADVISORY_LOCK_KEY = {
  namespace: 1953459553,
  lockId: 1,
} as const;

export interface AppliedMigrationRecord {
  version: string;
  name: string;
  checksum: string;
  execution_ms: number;
  applied_at: Date | string;
}

export interface RunMigrationsOptions {
  pool: Pick<Pool, 'connect'>;
  migrationsDir?: string;
  schema?: string;
  lockTimeoutMs?: number;
  lockPollIntervalMs?: number;
  statementTimeoutMs?: number;
}

export interface RunMigrationsResult {
  applied: Array<{ version: string; name: string; executionMs: number }>;
  alreadyAppliedCount: number;
}

export function getDefaultMigrationsDir(): string {
  return path.resolve(import.meta.dirname, '../../migrations');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

async function acquireAdvisoryLock(
  client: Pick<PoolClient, 'query'>,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<void> {
  const deadline = Date.now() + Math.max(50, timeoutMs);
  const interval = Math.max(10, pollIntervalMs);

  while (true) {
    const res = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
      [MIGRATION_ADVISORY_LOCK_KEY.namespace, MIGRATION_ADVISORY_LOCK_KEY.lockId],
    );
    if (res.rows[0]?.acquired === true) {
      return;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new MigrationError(
        'MIGRATION_LOCK_TIMEOUT',
        `Timed out waiting ${timeoutMs}ms to acquire migration advisory lock`,
      );
    }

    await sleep(Math.min(interval, remaining));
  }
}

async function ensureMigrationsTable(
  client: Pick<PoolClient, 'query'>,
  schema: string,
): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "${schema}".schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      execution_ms INTEGER NOT NULL CHECK (execution_ms >= 0),
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function validateAppliedChecksums(
  appliedRows: AppliedMigrationRecord[],
  diskMigrations: MigrationFile[],
): Set<string> {
  const diskByVersion = new Map(diskMigrations.map((m) => [m.version, m]));
  const appliedVersions = new Set<string>();

  for (const row of appliedRows) {
    const disk = diskByVersion.get(row.version);
    if (!disk) {
      throw new MigrationError(
        'MIGRATION_MISSING_FROM_DISK',
        `Applied migration ${row.version} (${row.name}) is missing from migrations directory`,
      );
    }
    if (disk.checksum !== row.checksum) {
      throw new MigrationError(
        'MIGRATION_CHECKSUM_MISMATCH',
        `Checksum mismatch for applied migration ${row.version} (${disk.filename})`,
      );
    }
    appliedVersions.add(row.version);
  }

  return appliedVersions;
}

export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const schema = assertValidSchemaName(options.schema ?? 'public');
  const migrationsDir = options.migrationsDir ?? getDefaultMigrationsDir();
  const lockTimeoutMs = options.lockTimeoutMs ?? 10000;
  const lockPollIntervalMs = options.lockPollIntervalMs ?? 50;
  const statementTimeoutMs = options.statementTimeoutMs ?? 60000;

  const diskMigrations = await loadMigrations(migrationsDir);
  const client = await options.pool.connect();
  let lockAcquired = false;

  try {
    await client.query(`SET lock_timeout = '${Math.max(100, Math.trunc(lockTimeoutMs))}ms'`);
    await client.query(
      `SET statement_timeout = '${Math.max(1000, Math.trunc(statementTimeoutMs))}ms'`,
    );

    await acquireAdvisoryLock(client, lockTimeoutMs, lockPollIntervalMs);
    lockAcquired = true;

    await client.query(`SET search_path TO "${schema}", public`);
    await ensureMigrationsTable(client, schema);

    const existing = await client.query<AppliedMigrationRecord>(
      `SELECT version, name, checksum, execution_ms, applied_at FROM "${schema}".schema_migrations ORDER BY version ASC`,
    );
    const appliedVersions = validateAppliedChecksums(existing.rows, diskMigrations);
    const pending = diskMigrations.filter((m) => !appliedVersions.has(m.version));

    const newlyApplied: Array<{ version: string; name: string; executionMs: number }> = [];

    for (const migration of pending) {
      const startedAt = Date.now();
      if (migration.transactional) {
        try {
          await client.query('BEGIN');
          await client.query(migration.sql);
          const executionMs = Math.max(0, Date.now() - startedAt);
          await client.query(
            `INSERT INTO "${schema}".schema_migrations (version, name, checksum, execution_ms) VALUES ($1, $2, $3, $4)`,
            [migration.version, migration.name, migration.checksum, executionMs],
          );
          await client.query('COMMIT');
          newlyApplied.push({ version: migration.version, name: migration.name, executionMs });
        } catch (err) {
          try {
            await client.query('ROLLBACK');
          } catch {
            // Connection may already be closed; advisory lock will be released by PostgreSQL.
          }
          const detail = err instanceof Error ? err.message : 'Unknown database error';
          throw new MigrationError(
            'MIGRATION_FAILED',
            `Migration ${migration.filename} failed: ${detail}`,
          );
        }
      } else {
        try {
          await client.query(migration.sql);
          const executionMs = Math.max(0, Date.now() - startedAt);
          await client.query(
            `INSERT INTO "${schema}".schema_migrations (version, name, checksum, execution_ms) VALUES ($1, $2, $3, $4)`,
            [migration.version, migration.name, migration.checksum, executionMs],
          );
          newlyApplied.push({ version: migration.version, name: migration.name, executionMs });
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'Unknown database error';
          throw new MigrationError(
            'MIGRATION_FAILED',
            `Non-transactional migration ${migration.filename} failed: ${detail}`,
          );
        }
      }
    }

    return {
      applied: newlyApplied,
      alreadyAppliedCount: appliedVersions.size,
    };
  } finally {
    if (lockAcquired) {
      try {
        await client.query('RESET search_path');
      } catch {
        // Ignore search_path reset errors on broken connections.
      }
      try {
        await client.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [
          MIGRATION_ADVISORY_LOCK_KEY.namespace,
          MIGRATION_ADVISORY_LOCK_KEY.lockId,
        ]);
      } catch {
        // Ignore unlock errors on broken connections; session termination releases the lock.
      }
    }
    client.release();
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('migrate.ts') || process.argv[1].endsWith('migrate.js'));

if (isMainModule) {
  let pool: Pool | undefined;
  try {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    const result = await runMigrations({ pool });
    process.stdout.write(
      `Migrations complete: ${result.applied.length} applied, ${result.alreadyAppliedCount} already applied.\n`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Migration failed');
    process.exitCode = 1;
  } finally {
    if (pool) {
      await closePostgresPool(pool);
    }
  }
}
