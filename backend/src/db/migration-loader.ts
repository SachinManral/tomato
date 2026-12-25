import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export interface MigrationFile {
  version: string;
  numericVersion: number;
  name: string;
  filename: string;
  sql: string;
  checksum: string;
  transactional: boolean;
}

export class MigrationError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_SCHEMA_NAME'
      | 'INVALID_MIGRATION_FILENAME'
      | 'DUPLICATE_MIGRATION_VERSION'
      | 'MIGRATION_CHECKSUM_MISMATCH'
      | 'MIGRATION_MISSING_FROM_DISK'
      | 'MIGRATION_FAILED'
      | 'MIGRATION_LOCK_TIMEOUT'
      | 'MIGRATION_VERIFICATION_FAILED'
      | 'UNSAFE_RESET_BLOCKED',
    message: string,
  ) {
    super(message);
    this.name = 'MigrationError';
  }
}

const VALID_SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const MIGRATION_FILENAME_PATTERN = /^(\d{3,})_([a-z0-9_]+)\.sql$/;
const NO_TRANSACTION_DIRECTIVE = /^--\s*migration:\s*no-transaction\b/im;

export function assertValidSchemaName(schemaName: string): string {
  if (!VALID_SCHEMA_PATTERN.test(schemaName)) {
    throw new MigrationError(
      'INVALID_SCHEMA_NAME',
      `Invalid PostgreSQL schema name "${schemaName}"`,
    );
  }
  return schemaName;
}

export function computeMigrationChecksum(sql: string): string {
  const normalized = sql.replace(/\r\n/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export async function loadMigrations(migrationsDir: string): Promise<MigrationFile[]> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.sql'));

  const seenVersions = new Set<string>();
  const migrations: MigrationFile[] = [];

  for (const entry of sqlFiles) {
    const match = MIGRATION_FILENAME_PATTERN.exec(entry.name);
    if (!match || !match[1] || !match[2]) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILENAME',
        `Invalid migration filename "${entry.name}". Expected NNN_snake_case.sql`,
      );
    }

    const version = match[1];
    const name = match[2];
    if (seenVersions.has(version)) {
      throw new MigrationError(
        'DUPLICATE_MIGRATION_VERSION',
        `Duplicate migration version "${version}" found in "${entry.name}"`,
      );
    }
    seenVersions.add(version);

    const fullPath = path.join(migrationsDir, entry.name);
    const sql = await readFile(fullPath, 'utf8');

    migrations.push({
      version,
      numericVersion: Number.parseInt(version, 10),
      name,
      filename: entry.name,
      sql,
      checksum: computeMigrationChecksum(sql),
      transactional: !NO_TRANSACTION_DIRECTIVE.test(sql),
    });
  }

  migrations.sort(
    (a, b) => a.numericVersion - b.numericVersion || a.version.localeCompare(b.version),
  );
  return migrations;
}
