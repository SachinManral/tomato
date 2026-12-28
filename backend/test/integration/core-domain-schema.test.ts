import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { runMigrations } from '../../src/db/migrate.js';
import { verifyMigrations } from '../../src/db/migration-status.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';

describe('Phase 1B.1 core domain schema integration', () => {
  let pool: Pool;
  let testSchema: string;

  beforeAll(async () => {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    testSchema = `core_schema_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await pool.query(`CREATE SCHEMA "${testSchema}"`);
  });

  afterAll(async () => {
    if (pool && testSchema) {
      await pool.query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
      await closePostgresPool(pool);
    }
  });

  it('applies all repository migrations in a custom schema and is idempotent on re-run', async () => {
    const first = await runMigrations({ pool, schema: testSchema });
    expect(first.applied.map((m) => m.version)).toEqual([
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

    const second = await runMigrations({ pool, schema: testSchema });
    expect(second.applied).toEqual([]);
    expect(second.alreadyAppliedCount).toBe(9);

    const verified = await verifyMigrations({ pool, schema: testSchema });
    expect(verified.applied).toHaveLength(9);
    expect(verified.applied.map((m) => m.version)).toEqual([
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

    const tablesResult = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [testSchema],
    );
    expect(tablesResult.rows.map((r) => r.tablename)).toEqual([
      'actors',
      'dispatch_states',
      'idempotency_keys',
      'menu_items',
      'order_assignments',
      'order_events',
      'order_items',
      'orders',
      'outbox',
      'payment_webhook_events',
      'payments',
      'restaurants',
      'rider_offers',
      'riders',
      'schema_migrations',
    ]);

    const columnsResult = await pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = $1
         AND (
           (table_name = 'rider_offers' AND column_name = 'dispatch_cycle')
           OR (table_name = 'outbox' AND column_name IN ('locked_until', 'publish_attempts', 'last_error'))
         )`,
      [testSchema],
    );
    const colKeys = new Set(columnsResult.rows.map((r) => `${r.table_name}.${r.column_name}`));
    expect(colKeys.has('rider_offers.dispatch_cycle')).toBe(true);
    expect(colKeys.has('outbox.locked_until')).toBe(true);
    expect(colKeys.has('outbox.publish_attempts')).toBe(true);
    expect(colKeys.has('outbox.last_error')).toBe(true);

    const indexesResult = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1`,
      [testSchema],
    );
    const indexNames = new Set(indexesResult.rows.map((r) => r.indexname));
    expect(indexNames.has('idx_actors_type_active')).toBe(true);
    expect(indexNames.has('idx_restaurants_active')).toBe(true);
    expect(indexNames.has('idx_riders_active_available')).toBe(true);
    expect(indexNames.has('idx_riders_location_gist')).toBe(true);
    expect(indexNames.has('idx_riders_presence_freshness')).toBe(true);
    expect(indexNames.has('uq_rider_offers_order_pending')).toBe(true);
    expect(indexNames.has('idx_rider_offers_rider_pending')).toBe(true);
    expect(indexNames.has('idx_menu_items_restaurant_available')).toBe(true);
    expect(indexNames.has('uq_order_assignments_order_active')).toBe(true);
    expect(indexNames.has('idx_order_assignments_rider_active')).toBe(true);
    expect(indexNames.has('idx_dispatch_states_retry')).toBe(true);
    expect(indexNames.has('idx_outbox_claimable')).toBe(true);
  });

  it('enforces actor types, profile matching, rider capacity invariants, and catalog constraints', async () => {
    const customerRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('customer') RETURNING id`,
    );
    const restaurantActorRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('restaurant') RETURNING id`,
    );
    const riderActorRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('rider') RETURNING id`,
    );

    const customerId = customerRes.rows[0]!.id;
    const restaurantActorId = restaurantActorRes.rows[0]!.id;
    const riderActorId = riderActorRes.rows[0]!.id;

    // Invalid actor_type rejected
    await expect(
      pool.query(`INSERT INTO "${testSchema}".actors (actor_type) VALUES ('promoter')`),
    ).rejects.toThrow();

    // Wrong actor/profile type combinations rejected
    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".restaurants (actor_id, name, address_line1, city, lat, lng)
         VALUES ($1, 'Bad Resto', '123 Main', 'Noida', 28.5, 77.3)`,
        [customerId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(`INSERT INTO "${testSchema}".riders (actor_id, capacity) VALUES ($1, 2)`, [
        restaurantActorId,
      ]),
    ).rejects.toThrow();

    // Valid restaurant profile
    const restaurantRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".restaurants (actor_id, name, address_line1, city, lat, lng)
       VALUES ($1, 'Tomato Kitchen', '10 Market Rd', 'Noida', 28.47, 77.50) RETURNING id`,
      [restaurantActorId],
    );
    const restaurantId = restaurantRes.rows[0]!.id;

    // Valid rider profile
    await pool.query(
      `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
       VALUES ($1, 2, 1, 1)`,
      [riderActorId],
    );

    // Rider capacity & load invariants
    const rider2 = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('rider') RETURNING id`,
    );
    const rider2Id = rider2.rows[0]!.id;

    await expect(
      pool.query(`INSERT INTO "${testSchema}".riders (actor_id, capacity) VALUES ($1, 0)`, [
        rider2Id,
      ]),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
         VALUES ($1, 2, -1, 0)`,
        [rider2Id],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
         VALUES ($1, 2, 2, 1)`,
        [rider2Id],
      ),
    ).rejects.toThrow();

    // Menu item constraints (price_minor, currency, FK)
    await pool.query(
      `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
       VALUES ($1, 'Margherita Pizza', 24900, 'INR')`,
      [restaurantId],
    );

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Negative Item', -100, 'INR')`,
        [restaurantId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Bad Currency', 1000, 'inr')`,
        [restaurantId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Orphan Item', 1000, 'INR')`,
        [randomUUID()],
      ),
    ).rejects.toThrow();

    // ON DELETE RESTRICT prevents cascading operational deletion
    await expect(
      pool.query(`DELETE FROM "${testSchema}".restaurants WHERE id = $1`, [restaurantId]),
    ).rejects.toThrow();
  });
});
