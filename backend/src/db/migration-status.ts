import type { Pool } from 'pg';
import { loadEnvFromProcess } from '../config/env.js';
import { closePostgresPool, createPostgresPool } from '../plugins/postgres.js';
import { getDefaultMigrationsDir, type AppliedMigrationRecord } from './migrate.js';
import { assertValidSchemaName, loadMigrations, MigrationError } from './migration-loader.js';

export interface MigrationStatusReport {
  schemaExists: boolean;
  applied: Array<{ version: string; name: string; appliedAt: string; executionMs: number }>;
  pending: Array<{ version: string; name: string; filename: string }>;
  checksumMismatches: Array<{ version: string; filename: string }>;
  missingFromDisk: Array<{ version: string; name: string }>;
}

export interface MigrationStatusOptions {
  pool: Pick<Pool, 'query'>;
  migrationsDir?: string;
  schema?: string;
}

export async function getMigrationStatus(
  options: MigrationStatusOptions,
): Promise<MigrationStatusReport> {
  const schema = assertValidSchemaName(options.schema ?? 'public');
  const migrationsDir = options.migrationsDir ?? getDefaultMigrationsDir();
  const diskMigrations = await loadMigrations(migrationsDir);

  const regResult = await options.pool.query<{ oid: string | null }>(
    'SELECT to_regclass($1) AS oid',
    [`${schema}.schema_migrations`],
  );
  const schemaExists = Boolean(regResult.rows[0]?.oid);

  if (!schemaExists) {
    return {
      schemaExists: false,
      applied: [],
      pending: diskMigrations.map((m) => ({
        version: m.version,
        name: m.name,
        filename: m.filename,
      })),
      checksumMismatches: [],
      missingFromDisk: [],
    };
  }

  const appliedResult = await options.pool.query<AppliedMigrationRecord>(
    `SELECT version, name, checksum, execution_ms, applied_at FROM "${schema}".schema_migrations ORDER BY version ASC`,
  );

  const diskByVersion = new Map(diskMigrations.map((m) => [m.version, m]));
  const appliedVersions = new Set<string>();
  const applied: MigrationStatusReport['applied'] = [];
  const checksumMismatches: MigrationStatusReport['checksumMismatches'] = [];
  const missingFromDisk: MigrationStatusReport['missingFromDisk'] = [];

  for (const row of appliedResult.rows) {
    appliedVersions.add(row.version);
    const appliedAt =
      row.applied_at instanceof Date ? row.applied_at.toISOString() : String(row.applied_at);
    applied.push({
      version: row.version,
      name: row.name,
      appliedAt,
      executionMs: row.execution_ms,
    });

    const disk = diskByVersion.get(row.version);
    if (!disk) {
      missingFromDisk.push({ version: row.version, name: row.name });
    } else if (disk.checksum !== row.checksum) {
      checksumMismatches.push({ version: row.version, filename: disk.filename });
    }
  }

  const pending = diskMigrations
    .filter((m) => !appliedVersions.has(m.version))
    .map((m) => ({ version: m.version, name: m.name, filename: m.filename }));

  return {
    schemaExists: true,
    applied,
    pending,
    checksumMismatches,
    missingFromDisk,
  };
}

export async function verifyMigrations(
  options: MigrationStatusOptions,
): Promise<MigrationStatusReport> {
  const report = await getMigrationStatus(options);
  const issues: string[] = [];

  if (!report.schemaExists) {
    issues.push('schema_migrations table does not exist');
  }
  if (report.pending.length > 0) {
    issues.push(`${report.pending.length} pending migration(s)`);
  }
  if (report.checksumMismatches.length > 0) {
    issues.push(
      `checksum mismatch on ${report.checksumMismatches.map((m) => m.filename).join(', ')}`,
    );
  }
  if (report.missingFromDisk.length > 0) {
    issues.push(
      `missing migration file(s) for ${report.missingFromDisk.map((m) => m.version).join(', ')}`,
    );
  }

  if (issues.length > 0) {
    throw new MigrationError(
      'MIGRATION_VERIFICATION_FAILED',
      `Migration verification failed: ${issues.join('; ')}`,
    );
  }

  return report;
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('migration-status.ts') ||
    process.argv[1].endsWith('migration-status.js'));

if (isMainModule) {
  const verifyMode = process.argv.includes('--verify');
  let pool: Pool | undefined;
  try {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    const report = verifyMode
      ? await verifyMigrations({ pool })
      : await getMigrationStatus({ pool });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Migration status check failed');
    process.exitCode = 1;
  } finally {
    if (pool) {
      await closePostgresPool(pool);
    }
  }
}
