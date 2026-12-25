# Tomato Live Database Migrations

## Conventions

- **Naming:** `NNN_snake_case_description.sql` (e.g., `001_enable_extensions.sql`). Duplicate version numbers are rejected.
- **Coordinate Reference System:** WGS 84 (`SRID 4326`) using `GEOGRAPHY(Point, 4326)` for distance/proximity queries in meters.
- **Timestamps:** All timestamps are stored in UTC (`TIMESTAMPTZ`).
- **Line endings:** Normalized to LF before computing SHA-256 checksums.

## Execution Guarantees

1. Acquires a PostgreSQL session advisory lock (`pg_advisory_lock`) with a bounded `lock_timeout` (`10s` default) so concurrent deployment runners serialize safely.
2. Tracks applied migrations in `schema_migrations` (`version`, `name`, `checksum`, `execution_ms`, `applied_at`).
3. Verifies SHA-256 checksums of all previously applied migrations before applying pending ones.
4. Runs each migration in a single transaction (`BEGIN ... COMMIT`) by default; failed migrations roll back and are never marked applied.
5. Releases the advisory lock in `finally` (and PostgreSQL automatically releases session locks if the connection drops).

### Non-transactional DDL (`-- migration: no-transaction`)

PostgreSQL statements such as `CREATE INDEX CONCURRENTLY` or `ALTER SYSTEM` cannot execute inside a transaction block. Place `-- migration: no-transaction` at the top of the `.sql` file when required. Keep non-transactional files minimal and idempotent (`IF NOT EXISTS`).

## Operations & Recovery

- **Fresh database / pending migrations:** `npm run db:migrate`
- **Inspect status:** `npm run db:migrate:status`
- **Verify zero pending & zero checksum drift:** `npm run db:migrate:verify`
- **Isolated local dev/test reset:** `ALLOW_DEV_DB_RESET=true npm run db:reset:dev` (strictly blocked when `NODE_ENV=production`)
- **Failed migration recovery:** Transactional migrations roll back automatically. Fix the SQL (or add a new forward-fix migration if a non-transactional step partially succeeded) and re-run `npm run db:migrate`.
- **Checksum mismatch:** Never edit an already-applied migration file. Restore the original file and create a new numbered forward-fix migration.
- **Production backup/restore:** Always take a `pg_dump` / snapshot before destructive schema changes; prefer forward-only repair over automatic down-migrations.
