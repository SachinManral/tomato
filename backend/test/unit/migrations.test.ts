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
import { runMigrations } from '../../src/db/migrate.js';
import { getMigrationStatus, verifyMigrations } from '../../src/db/migration-status.js';
import { assertDevResetAllowed } from '../../src/db/reset-dev.js';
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

  it('acquires advisory lock, commits transactional migrations, and releases lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('FROM "public".schema_migrations')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    const result = await runMigrations({ pool: pool as never, migrationsDir: dir });
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.version).toBe('001');
    expect(queries.some((q) => q.includes('pg_advisory_lock'))).toBe(true);
    expect(queries).toContain('BEGIN');
    expect(queries).toContain('COMMIT');
    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back failed migration, does not record it, and still unlocks advisory lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_bad.sql'), 'INVALID SQL SYNTAX;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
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

  it('detects checksum mismatch and missing migration files', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const mismatchClient = {
      query: vi.fn(async (sql: string) => {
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

  it('blocks dev database reset in production, without opt-in, or on non-local hosts', () => {
    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
        { ALLOW_DEV_DB_RESET: 'true' },
      ),
    ).toThrow(MigrationError);

    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
        {},
      ),
    ).toThrow(MigrationError);

    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@prod.db.example.com:5432/db' },
        { ALLOW_DEV_DB_RESET: 'true' },
      ),
    ).toThrow(MigrationError);

    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' },
        { ALLOW_DEV_DB_RESET: 'true' },
      ),
    ).not.toThrow();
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
