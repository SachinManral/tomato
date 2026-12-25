import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { MIGRATION_ADVISORY_LOCK_KEY, runMigrations } from '../../src/db/migrate.js';
import { getMigrationStatus, verifyMigrations } from '../../src/db/migration-status.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';

describe('PostgreSQL/PostGIS migration integration', () => {
  let pool: Pool;
  const tempDirs: string[] = [];
  const createdSchemas: string[] = [];

  beforeAll(async () => {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
  });

  afterAll(async () => {
    for (const schema of createdSchemas) {
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    if (pool) {
      await closePostgresPool(pool);
    }
  });

  async function createIsolatedSchema(): Promise<string> {
    const schema = `mig_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await pool.query(`CREATE SCHEMA "${schema}"`);
    createdSchemas.push(schema);
    return schema;
  }

  async function createTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'tomato-mig-int-'));
    tempDirs.push(dir);
    return dir;
  }

  it('applies repository migrations on a fresh schema, enables PostGIS, and is idempotent on re-run', async () => {
    const schema = await createIsolatedSchema();

    const before = await getMigrationStatus({ pool, schema });
    expect(before.schemaExists).toBe(false);
    expect(before.pending.length).toBeGreaterThan(0);

    const first = await runMigrations({ pool, schema });
    expect(first.applied.length).toBeGreaterThan(0);
    expect(first.alreadyAppliedCount).toBe(0);

    const postgis = await pool.query<{ version: string }>('SELECT PostGIS_Version() AS version');
    expect(postgis.rows[0]?.version).toBeTruthy();

    const second = await runMigrations({ pool, schema });
    expect(second.applied).toEqual([]);
    expect(second.alreadyAppliedCount).toBe(first.applied.length);

    const verified = await verifyMigrations({ pool, schema });
    expect(verified.pending).toEqual([]);
    expect(verified.checksumMismatches).toEqual([]);
  });

  it('detects checksum mismatch and duplicate migration versions', async () => {
    const schema = await createIsolatedSchema();
    const dir = await createTempDir();
    await writeFile(path.join(dir, '001_sample.sql'), `CREATE TABLE "${schema}".t1 (id INT);`);

    await runMigrations({ pool, migrationsDir: dir, schema });

    await writeFile(path.join(dir, '001_sample.sql'), `CREATE TABLE "${schema}".t1 (id BIGINT);`);
    await expect(runMigrations({ pool, migrationsDir: dir, schema })).rejects.toMatchObject({
      code: 'MIGRATION_CHECKSUM_MISMATCH',
    });

    await writeFile(path.join(dir, '001_duplicate.sql'), 'SELECT 1;');
    await expect(runMigrations({ pool, migrationsDir: dir, schema })).rejects.toMatchObject({
      code: 'DUPLICATE_MIGRATION_VERSION',
    });
  });

  it('rolls back invalid SQL migrations, does not mark them applied, and releases advisory lock', async () => {
    const schema = await createIsolatedSchema();
    const dir = await createTempDir();
    await writeFile(
      path.join(dir, '001_invalid.sql'),
      `CREATE TABLE "${schema}".ok_before_fail (id INT); INVALID SQL HERE;`,
    );

    await expect(runMigrations({ pool, migrationsDir: dir, schema })).rejects.toMatchObject({
      code: 'MIGRATION_FAILED',
    });

    const status = await getMigrationStatus({ pool, migrationsDir: dir, schema });
    expect(status.applied).toEqual([]);
    expect(status.pending).toHaveLength(1);

    const lockCheck = await pool.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
      [MIGRATION_ADVISORY_LOCK_KEY.namespace, MIGRATION_ADVISORY_LOCK_KEY.lockId],
    );
    expect(lockCheck.rows[0]?.acquired).toBe(true);
    await pool.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [
      MIGRATION_ADVISORY_LOCK_KEY.namespace,
      MIGRATION_ADVISORY_LOCK_KEY.lockId,
    ]);
  });

  it('serializes concurrent migration runners and times out cleanly when lock is held', async () => {
    const schema = await createIsolatedSchema();
    const dir = await createTempDir();
    await writeFile(
      path.join(dir, '001_slow.sql'),
      `SELECT pg_sleep(0.2); CREATE TABLE "${schema}".concurrent_tbl (id INT PRIMARY KEY);`,
    );

    const [r1, r2] = await Promise.all([
      runMigrations({ pool, migrationsDir: dir, schema }),
      runMigrations({ pool, migrationsDir: dir, schema }),
    ]);

    expect(r1.applied.length + r2.applied.length).toBe(1);

    const status = await verifyMigrations({ pool, migrationsDir: dir, schema });
    expect(status.applied).toHaveLength(1);

    const blocker = await pool.connect();
    try {
      const locked = await blocker.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
        [MIGRATION_ADVISORY_LOCK_KEY.namespace, MIGRATION_ADVISORY_LOCK_KEY.lockId],
      );
      expect(locked.rows[0]?.acquired).toBe(true);

      await expect(
        runMigrations({
          pool,
          migrationsDir: dir,
          schema,
          lockTimeoutMs: 120,
          lockPollIntervalMs: 25,
        }),
      ).rejects.toMatchObject({ code: 'MIGRATION_LOCK_TIMEOUT' });
    } finally {
      await blocker.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [
        MIGRATION_ADVISORY_LOCK_KEY.namespace,
        MIGRATION_ADVISORY_LOCK_KEY.lockId,
      ]);
      blocker.release();
    }
  });

  it('handles non-transactional migration failure without recording it in schema_migrations', async () => {
    const schema = await createIsolatedSchema();
    const dir = await createTempDir();
    await writeFile(
      path.join(dir, '001_notx_fail.sql'),
      `-- migration: no-transaction\nCREATE TABLE "${schema}".non_tx_partial (id INT);\nINVALID SQL STATEMENT;`,
    );

    await expect(runMigrations({ pool, migrationsDir: dir, schema })).rejects.toMatchObject({
      code: 'MIGRATION_FAILED',
    });

    const status = await getMigrationStatus({ pool, migrationsDir: dir, schema });
    expect(status.applied).toEqual([]);
    expect(status.pending).toHaveLength(1);
  });
});
