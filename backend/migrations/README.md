# Tomato Live Database Migrations

## Conventions

- **Naming:** `NNN_snake_case_description.sql` (e.g., `001_enable_extensions.sql`). Duplicate version numbers are rejected.
- **Coordinate Reference System:** WGS 84 (`SRID 4326`) using `GEOGRAPHY(Point, 4326)` for distance/proximity queries in meters.
- **Rider location:** Migration 003 adds nullable `riders.location GEOGRAPHY(Point, 4326)` and a GiST index. Phase 2 evaluator provisioning seeds an initial fixture point. Migration 007 adds `location_recorded_at`, server-managed `last_seen_at`, optional telemetry, a freshness index and the pending-offer table. Seed coordinates alone do not mark a rider online; a live ping is required.
- **Timestamps:** All timestamps are stored in UTC (`TIMESTAMPTZ` with `DEFAULT NOW()`).
- **Schema isolation:** `runMigrations` sets `SET search_path TO "<schema>", public` before executing migration SQL and `RESET search_path` in `finally`, so unqualified tables are created in the configured schema while `public` PostGIS types remain resolvable.
- **Line endings:** Normalized to LF before computing SHA-256 checksums.

## Migration history

- `007_rider_location_presence_and_offers.sql` adds durable rider location/presence timestamps and optional heading/speed metadata; it adds a freshness index and the pending-offer table with one-pending-offer-per-order uniqueness.

## Execution Guarantees

1. Acquires a two-integer PostgreSQL session advisory lock (`pg_try_advisory_lock(1953459553, 1)`) using bounded polling (`50ms` default) up to `lockTimeoutMs` (`10s` default) so concurrent deployment runners serialize safely and fail deterministically on lock timeout instead of blocking indefinitely.
2. Tracks applied migrations in `schema_migrations` (`version`, `name`, `checksum`, `execution_ms`, `applied_at`).
3. Verifies SHA-256 checksums of all previously applied migrations before applying pending ones.
4. Runs each migration in a single transaction (`BEGIN ... COMMIT`) by default; failed migrations roll back and are never marked applied.
5. Releases the advisory lock in `finally` only when acquired (and PostgreSQL automatically releases session locks if the connection drops).

### Non-transactional DDL (`-- migration: no-transaction`)

PostgreSQL statements such as `CREATE INDEX CONCURRENTLY` or `ALTER SYSTEM` cannot execute inside a transaction block. Place `-- migration: no-transaction` at the top of the `.sql` file when required. Keep non-transactional files minimal and idempotent (`IF NOT EXISTS`).

## Operations & Recovery

- **Fresh database / pending migrations:** `npm run db:migrate`
- **Inspect status:** `npm run db:migrate:status`
- **Verify zero pending & zero checksum drift:** `npm run db:migrate:verify`
- **Isolated local dev/test reset:** `ALLOW_DEV_DB_RESET=true npm run db:reset:dev` (enforced inside `resetDevDatabase()` itself: strictly blocked when `NODE_ENV=production`, without `ALLOW_DEV_DB_RESET=true`, or against non-local database hosts)
- **Failed migration recovery:** Transactional migrations roll back automatically. Non-transactional migrations (`-- migration: no-transaction`) cannot be automatically rolled back by PostgreSQL; inspect partial DDL state, repair or make the statement idempotent (`IF NOT EXISTS`), and re-run `npm run db:migrate`.
- **Checksum mismatch:** Never edit an already-applied migration file. Restore the original file and create a new numbered forward-fix migration.
- **Production backup/restore:** Always take a `pg_dump` / snapshot before destructive schema changes; prefer forward-only repair over automatic down-migrations.
