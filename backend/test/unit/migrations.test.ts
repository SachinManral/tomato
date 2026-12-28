import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertValidSchemaName,
  computeMigrationChecksum,
  loadMigrations,
  MigrationError,
} from '../../src/db/migration-loader.js';
import {
  getDefaultMigrationsDir,
  MIGRATION_ADVISORY_LOCK_KEY,
  runMigrations,
} from '../../src/db/migrate.js';
import { getMigrationStatus, verifyMigrations } from '../../src/db/migration-status.js';
import { assertDevResetAllowed, resetDevDatabase } from '../../src/db/reset-dev.js';
import { withTransaction } from '../../src/plugins/postgres.js';

describe('migration loader and validation', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function makeTempMigrationsDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'tomato-mig-unit-'));
    tempDirs.push(dir);
    return dir;
  }

  it('uses a valid two-integer PostgreSQL advisory lock key', () => {
    expect(Number.isInteger(MIGRATION_ADVISORY_LOCK_KEY.namespace)).toBe(true);
    expect(Number.isInteger(MIGRATION_ADVISORY_LOCK_KEY.lockId)).toBe(true);
    expect(MIGRATION_ADVISORY_LOCK_KEY.namespace).toBeGreaterThan(0);
    expect(MIGRATION_ADVISORY_LOCK_KEY.namespace).toBeLessThanOrEqual(2147483647);
    expect(MIGRATION_ADVISORY_LOCK_KEY.lockId).toBeGreaterThan(0);
  });

  it('validates PostgreSQL schema names against strict allowlist', () => {
    expect(assertValidSchemaName('public')).toBe('public');
    expect(assertValidSchemaName('tomato_app_1')).toBe('tomato_app_1');
    expect(() => assertValidSchemaName('public; DROP TABLE users')).toThrow(MigrationError);
    expect(() => assertValidSchemaName('Public')).toThrow(MigrationError);
    expect(() => assertValidSchemaName('')).toThrow(MigrationError);
  });

  it('normalizes CRLF and LF line endings when computing checksums', () => {
    const lf = 'SELECT 1;\nSELECT 2;\n';
    const crlf = 'SELECT 1;\r\nSELECT 2;\r\n';
    expect(computeMigrationChecksum(lf)).toBe(computeMigrationChecksum(crlf));
  });

  it('handles an empty migrations directory cleanly', async () => {
    const dir = await makeTempMigrationsDir();
    const loaded = await loadMigrations(dir);
    expect(loaded).toEqual([]);

    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const res = await runMigrations({
      pool: { connect: vi.fn().mockResolvedValue(client) } as never,
      migrationsDir: dir,
    });
    expect(res).toEqual({ applied: [], alreadyAppliedCount: 0 });
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('loads migrations in numeric order and detects no-transaction directive', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(
      path.join(dir, '002_idx.sql'),
      '-- migration: no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_x ON t(a);\n',
    );
    await writeFile(path.join(dir, '001_init.sql'), 'CREATE EXTENSION IF NOT EXISTS postgis;\n');

    const loaded = await loadMigrations(dir);
    expect(loaded.map((m) => m.version)).toEqual(['001', '002']);
    expect(loaded[0]?.transactional).toBe(true);
    expect(loaded[1]?.transactional).toBe(false);
  });

  it('rejects invalid filenames and duplicate migration versions', async () => {
    const invalidDir = await makeTempMigrationsDir();
    await writeFile(path.join(invalidDir, 'bad_name.sql'), 'SELECT 1;');
    await expect(loadMigrations(invalidDir)).rejects.toMatchObject({
      code: 'INVALID_MIGRATION_FILENAME',
    });

    const dupDir = await makeTempMigrationsDir();
    await writeFile(path.join(dupDir, '001_first.sql'), 'SELECT 1;');
    await writeFile(path.join(dupDir, '001_second.sql'), 'SELECT 2;');
    await expect(loadMigrations(dupDir)).rejects.toMatchObject({
      code: 'DUPLICATE_MIGRATION_VERSION',
    });
  });

  it('acquires two-int advisory lock, commits transactional migrations, and releases lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    const result = await runMigrations({
      pool: pool as never,
      migrationsDir: dir,
      schema: 'custom_app',
    });
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.version).toBe('001');
    expect(queries.some((q) => q.includes('pg_try_advisory_lock($1::int4, $2::int4)'))).toBe(true);
    expect(queries).toContain('SET search_path TO "custom_app", public');
    expect(queries.some((q) => q.includes('applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()'))).toBe(
      true,
    );
    expect(queries).toContain('BEGIN');
    expect(queries).toContain('COMMIT');
    expect(queries).toContain('RESET search_path');
    expect(queries.some((q) => q.includes('pg_advisory_unlock($1::int4, $2::int4)'))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('loads repository migrations in numeric order through Phase 7 observability migration', async () => {
    const repoMigrations = await loadMigrations(getDefaultMigrationsDir());
    expect(repoMigrations.map((m) => m.version)).toEqual([
      '001',
      '002',
      '003',
      '004',
      '005',
      '006',
      '007',
      '008',
      '009',
    ]);
    expect(repoMigrations[1]?.filename).toBe('002_core_actors_restaurants_riders_catalog.sql');
    expect(repoMigrations[2]?.filename).toBe('003_rider_initial_locations.sql');
    expect(repoMigrations[3]?.filename).toBe('004_orders_idempotency_and_outbox.sql');
    expect(repoMigrations[4]?.filename).toBe('005_phase_3_order_integrity.sql');
    expect(repoMigrations[5]?.filename).toBe('006_payment_webhook_ledger.sql');
    expect(repoMigrations[6]?.filename).toBe('007_rider_location_presence_and_offers.sql');
    expect(repoMigrations[7]?.filename).toBe('008_phase_6_dispatch_and_assignments.sql');
    expect(repoMigrations[8]?.filename).toBe('009_phase_7_performance_observability.sql');
  });

  it('times out bounded advisory lock acquisition without running migrations or unlocking', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: false }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(client) } as never,
        migrationsDir: dir,
        lockTimeoutMs: 60,
        lockPollIntervalMs: 15,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_LOCK_TIMEOUT' });

    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(false);
    expect(queries.some((q) => q.includes('schema_migrations'))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back failed transactional migration, does not record it, and still unlocks advisory lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_bad.sql'), 'INVALID SQL SYNTAX;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('INVALID SQL SYNTAX')) {
          throw new Error('syntax error at or near "INVALID"');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    await expect(runMigrations({ pool: pool as never, migrationsDir: dir })).rejects.toMatchObject({
      code: 'MIGRATION_FAILED',
    });
    expect(queries).toContain('ROLLBACK');
    expect(queries.some((q) => q.includes('INSERT INTO'))).toBe(false);
    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('runs non-transactional migrations without BEGIN/COMMIT and does not record on failure', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(
      path.join(dir, '001_notx.sql'),
      '-- migration: no-transaction\nCREATE INDEX CONCURRENTLY idx_fail ON missing(id);\n',
    );

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('CREATE INDEX CONCURRENTLY')) {
          throw new Error('relation "missing" does not exist');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(client) } as never,
        migrationsDir: dir,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_FAILED' });

    expect(queries).not.toContain('BEGIN');
    expect(queries).not.toContain('COMMIT');
    expect(queries.some((q) => q.includes('INSERT INTO'))).toBe(false);
    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
  });

  it('detects checksum mismatch and missing migration files', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const mismatchClient = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('FROM "public".schema_migrations')) {
          return {
            rows: [
              {
                version: '001',
                name: 'init',
                checksum: '0'.repeat(64),
                execution_ms: 5,
                applied_at: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(mismatchClient) } as never,
        migrationsDir: dir,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_CHECKSUM_MISMATCH' });

    const missingPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ oid: 'schema_migrations' }] };
        }
        return {
          rows: [
            {
              version: '999',
              name: 'deleted',
              checksum: '0'.repeat(64),
              execution_ms: 5,
              applied_at: new Date(),
            },
          ],
        };
      }),
    };
    const report = await getMigrationStatus({ pool: missingPool as never, migrationsDir: dir });
    expect(report.missingFromDisk).toEqual([{ version: '999', name: 'deleted' }]);
    await expect(
      verifyMigrations({ pool: missingPool as never, migrationsDir: dir }),
    ).rejects.toMatchObject({
      code: 'MIGRATION_VERIFICATION_FAILED',
    });
  });

  it('enforces reset safety at both assertDevResetAllowed and resetDevDatabase boundary', async () => {
    const querySpy = vi.fn();
    const fakePool = { query: querySpy, connect: vi.fn() };

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
        rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
        rawEnv: {},
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: {
          NODE_ENV: 'development',
          DATABASE_URL: 'postgresql://u:secretpass@prod.db.example.com:5432/db',
        },
        rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    expect(querySpy).not.toHaveBeenCalled();

    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/db' },
        { ALLOW_DEV_DB_RESET: 'true' },
      ),
    ).not.toThrow();

    const localClient = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const localPool = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      connect: vi.fn().mockResolvedValue(localClient),
    };

    await resetDevDatabase({
      pool: localPool as never,
      env: { NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
      rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      schema: 'public',
    });
    expect(localPool.query).toHaveBeenCalledWith('DROP SCHEMA IF EXISTS "public" CASCADE');
    expect(localPool.query).toHaveBeenCalledWith('CREATE SCHEMA "public"');
  });

  it('commits and rolls back cleanly in withTransaction', async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    const value = await withTransaction(pool, async () => 42);
    expect(value).toBe(42);
    expect(queries).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledTimes(1);

    queries.length = 0;
    await expect(
      withTransaction(pool, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledTimes(2);
  });
});
