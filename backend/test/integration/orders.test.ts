import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { issueActorToken } from '../../src/modules/auth/authentication.js';
import type { ActorRole } from '../../src/modules/auth/auth.types.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';
import { closeRedisClient, createRedisClient } from '../../src/plugins/redis.js';

describe('Phase 3 orders integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let pool: Pool;
  let redis: Redis;
  let app: FastifyInstance;
  let customerId: string;
  let otherCustomerId: string;
  let restaurantActorId: string;
  let otherRestaurantActorId: string;
  let adminId: string;
  let riderId: string;
  let restaurantId: string;
  let otherRestaurantId: string;
  let menuItemId: string;
  let otherMenuItemId: string;
  let customerToken: string;
  let otherCustomerToken: string;
  let restaurantToken: string;
  let otherRestaurantToken: string;
  let adminToken: string;
  let riderToken: string;
  const actorIds: string[] = [];

  async function createActor(role: ActorRole): Promise<string> {
    const result = await pool.query<{ id: string }>(
      'INSERT INTO actors (actor_type) VALUES ($1) RETURNING id',
      [role],
    );
    const id = result.rows[0]!.id;
    actorIds.push(id);
    return id;
  }

  async function createRestaurant(actorId: string, name: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      "INSERT INTO restaurants (actor_id, name, address_line1, city, lat, lng) VALUES ($1, $2, '10 Market Road', 'Noida', 28.47, 77.50) RETURNING id",
      [actorId, name],
    );
    return result.rows[0]!.id;
  }

  async function createMenuItem(profileId: string, name: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      "INSERT INTO menu_items (restaurant_id, name, price_minor, currency, is_available) VALUES ($1, $2, 24900, 'INR', TRUE) RETURNING id",
      [profileId, name],
    );
    return result.rows[0]!.id;
  }

  function token(id: string, role: ActorRole): string {
    return issueActorToken(app, env, { id, role });
  }

  const payload = () => ({
    restaurant_id: restaurantId,
    items: [{ menu_item_id: menuItemId, quantity: 1 }],
    delivery_address: {
      line1: '22 Example Street',
      city: 'Noida',
      postal_code: '201301',
      lat: 28.47,
      lng: 77.5,
    },
  });

  async function createOrder(key: string = randomUUID(), body = payload(), auth = customerToken) {
    return app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: 'Bearer ' + auth, 'idempotency-key': key },
      payload: body,
    });
  }

  async function changeStatus(orderId: string, newStatus: string, auth: string) {
    return app.inject({
      method: 'POST',
      url: '/api/orders/' + orderId + '/status',
      headers: { authorization: 'Bearer ' + auth },
      payload: { newStatus },
    });
  }

  beforeAll(async () => {
    env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    redis = createRedisClient(env);
    app = await buildApp({
      env,
      postgresPool: pool,
      redisClient: redis,
      rateLimitRedis: redis,
      logger: false,
    });
  }, 30000);

  beforeEach(async () => {
    actorIds.length = 0;
    customerId = await createActor('customer');
    otherCustomerId = await createActor('customer');
    restaurantActorId = await createActor('restaurant');
    otherRestaurantActorId = await createActor('restaurant');
    adminId = await createActor('admin');
    riderId = await createActor('rider');

    restaurantId = await createRestaurant(restaurantActorId, 'Phase 3 Test Restaurant');
    otherRestaurantId = await createRestaurant(otherRestaurantActorId, 'Other Test Restaurant');
    menuItemId = await createMenuItem(restaurantId, 'Test Meal');
    otherMenuItemId = await createMenuItem(otherRestaurantId, 'Other Restaurant Meal');

    customerToken = token(customerId, 'customer');
    otherCustomerToken = token(otherCustomerId, 'customer');
    restaurantToken = token(restaurantActorId, 'restaurant');
    otherRestaurantToken = token(otherRestaurantActorId, 'restaurant');
    adminToken = token(adminId, 'admin');
    riderToken = token(riderId, 'rider');
  });

  afterEach(async () => {
    if (actorIds.length === 0) return;
    await pool.query('DELETE FROM idempotency_keys WHERE actor_id = ANY($1::uuid[])', [actorIds]);
    await pool.query(
      'DELETE FROM orders WHERE customer_id = ANY($1::uuid[]) OR restaurant_id = ANY($2::uuid[])',
      [actorIds, [restaurantId, otherRestaurantId]],
    );
    await pool.query('DELETE FROM menu_items WHERE id = ANY($1::uuid[])', [
      [menuItemId, otherMenuItemId],
    ]);
    await pool.query('DELETE FROM restaurants WHERE id = ANY($1::uuid[])', [
      [restaurantId, otherRestaurantId],
    ]);
    await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [actorIds]);
  });

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
      redis ? closeRedisClient(redis) : Promise.resolve(),
    ]);
  });

  it('lists active restaurants from the public read-only catalog', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/catalog/restaurants',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().restaurants).toContainEqual({
      id: restaurantId,
      name: 'Phase 3 Test Restaurant',
      city: 'Noida',
      postal_code: null,
    });
  });

  it('returns available menu items with trusted server prices', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/catalog/restaurants/' + restaurantId + '/menu',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      restaurant: {
        id: restaurantId,
        name: 'Phase 3 Test Restaurant',
        city: 'Noida',
      },
      items: [
        {
          id: menuItemId,
          name: 'Test Meal',
          price: 249,
          currency: 'INR',
        },
      ],
    });

    await pool.query('UPDATE menu_items SET is_available = FALSE WHERE id = $1', [menuItemId]);
    const unavailable = await app.inject({
      method: 'GET',
      url: '/api/catalog/restaurants/' + restaurantId + '/menu',
    });
    expect(unavailable.statusCode).toBe(200);
    expect(unavailable.json().items).toEqual([]);
  });

  it('does not expose menus for missing or inactive restaurants', async () => {
    const missing = await app.inject({
      method: 'GET',
      url: '/api/catalog/restaurants/' + randomUUID() + '/menu',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('RESTAURANT_NOT_FOUND');

    await pool.query('UPDATE restaurants SET is_active = FALSE WHERE id = $1', [restaurantId]);
    const inactive = await app.inject({
      method: 'GET',
      url: '/api/catalog/restaurants/' + restaurantId + '/menu',
    });
    expect(inactive.statusCode).toBe(404);
  });

  it('creates an order with trusted item snapshots and atomic event/outbox records', async () => {
    const response = await createOrder('phase3-create-0001');
    expect(response.statusCode).toBe(201);
    const order = response.json();
    expect(order).toMatchObject({ status: 'PLACED', total: 249, currency: 'INR' });

    const persisted = await pool.query<{
      payment_status: string;
      delivery_address: { line1: string };
    }>('SELECT payment_status, delivery_address FROM orders WHERE id = $1', [order.id]);
    expect(persisted.rows[0]).toMatchObject({
      payment_status: 'PENDING',
      delivery_address: { line1: '22 Example Street' },
    });

    const items = await pool.query<{
      name_snapshot: string;
      unit_price_minor: number;
      line_total_minor: number;
    }>(
      'SELECT name_snapshot, unit_price_minor, line_total_minor FROM order_items WHERE order_id = $1',
      [order.id],
    );
    expect(items.rows).toEqual([
      {
        name_snapshot: 'Test Meal',
        unit_price_minor: 24900,
        line_total_minor: 24900,
      },
    ]);

    const events = await pool.query('SELECT id FROM order_events WHERE order_id = $1', [order.id]);
    const outbox = await pool.query('SELECT id FROM outbox WHERE order_id = $1', [order.id]);
    expect(events.rowCount).toBe(1);
    expect(outbox.rowCount).toBe(1);
  });

  it('replays the original response and rejects a key reused with a different normalized request', async () => {
    const key = 'phase3-idempotency-0001';
    const first = await createOrder(key);
    const replay = await createOrder(key);
    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(first.json());

    const different = payload();
    different.items[0]!.quantity = 2;
    const conflict = await createOrder(key, different);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const count = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM orders WHERE customer_id = $1',
      [customerId],
    );
    expect(count.rows[0]!.count).toBe('1');
  });

  it('creates exactly one order for concurrent identical idempotency requests', async () => {
    const key = 'phase3-concurrent-0001';
    const responses = await Promise.all([createOrder(key), createOrder(key), createOrder(key)]);
    expect(responses.every((response) => response.statusCode === 201)).toBe(true);
    expect(new Set(responses.map((response) => response.json().id)).size).toBe(1);
    const count = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM orders WHERE customer_id = $1',
      [customerId],
    );
    expect(count.rows[0]!.count).toBe('1');
  });

  it('enforces customer, restaurant-profile, admin and rider read authorization', async () => {
    const created = await createOrder('phase3-authz-0001');
    const orderId = created.json().id;
    const read = (auth: string) =>
      app.inject({
        method: 'GET',
        url: '/api/orders/' + orderId,
        headers: { authorization: 'Bearer ' + auth },
      });

    expect((await read(customerToken)).statusCode).toBe(200);
    expect((await read(otherCustomerToken)).statusCode).toBe(403);
    expect((await read(restaurantToken)).statusCode).toBe(200);
    expect((await read(otherRestaurantToken)).statusCode).toBe(403);
    expect((await read(adminToken)).statusCode).toBe(200);
    expect((await read(riderToken)).statusCode).toBe(403);
  });

  it('enforces payment-gated transitions and allows a no-op without duplicate events', async () => {
    const created = await createOrder('phase3-transition-0001');
    const orderId = created.json().id;
    const unpaid = await changeStatus(orderId, 'ACCEPTED', restaurantToken);
    expect(unpaid.statusCode).toBe(409);
    expect(unpaid.json().error.code).toBe('PAYMENT_REQUIRED');

    await pool.query("UPDATE orders SET payment_status = 'SUCCEEDED' WHERE id = $1", [orderId]);
    const accepted = await changeStatus(orderId, 'ACCEPTED', restaurantToken);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({ id: orderId, status: 'ACCEPTED', total: 249 });
    expect((await changeStatus(orderId, 'ACCEPTED', restaurantToken)).statusCode).toBe(200);
    expect((await changeStatus(orderId, 'READY', restaurantToken)).statusCode).toBe(200);
    expect((await changeStatus(orderId, 'PICKED_UP', adminToken)).statusCode).toBe(200);
    expect((await changeStatus(orderId, 'DELIVERED', adminToken)).statusCode).toBe(200);

    const events = await pool.query('SELECT id FROM order_events WHERE order_id = $1', [orderId]);
    const outbox = await pool.query(
      'SELECT id FROM outbox WHERE order_id = $1 AND published_at IS NULL',
      [orderId],
    );
    expect(events.rowCount).toBe(5);
    expect(outbox.rowCount).toBe(5);
  });

  it('does not let admins bypass the payment gate or cancel paid orders', async () => {
    const created = await createOrder('phase3-admin-payment-0001');
    const orderId = created.json().id;
    const adminAccept = await changeStatus(orderId, 'ACCEPTED', adminToken);
    expect(adminAccept.statusCode).toBe(403);

    await pool.query("UPDATE orders SET payment_status = 'SUCCEEDED' WHERE id = $1", [orderId]);
    const cancelled = await changeStatus(orderId, 'CANCELLED', adminToken);
    expect(cancelled.statusCode).toBe(409);
    expect(cancelled.json().error.code).toBe('CANCELLATION_NOT_ALLOWED');
  });

  it('allows only one event when concurrent requests compete for the same transition', async () => {
    const created = await createOrder('phase3-transition-race-0001');
    const orderId = created.json().id;
    await pool.query("UPDATE orders SET payment_status = 'SUCCEEDED' WHERE id = $1", [orderId]);

    const results = await Promise.all([
      changeStatus(orderId, 'ACCEPTED', restaurantToken),
      changeStatus(orderId, 'ACCEPTED', restaurantToken),
    ]);
    expect(results.every((response) => response.statusCode === 200)).toBe(true);
    const statusEvents = await pool.query(
      "SELECT id FROM order_events WHERE order_id = $1 AND new_status = 'ACCEPTED'",
      [orderId],
    );
    expect(statusEvents.rowCount).toBe(1);
  });

  it('allows a different customer to reuse an idempotency key without collision', async () => {
    const key = 'phase3-cross-actor-0001';
    const first = await createOrder(key);
    const second = await createOrder(key, payload(), otherCustomerToken);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.json().id).not.toBe(first.json().id);
  });

  it('rejects menu items belonging to another restaurant', async () => {
    const invalid = payload();
    invalid.items[0]!.menu_item_id = otherMenuItemId;
    const response = await createOrder('phase3-wrong-menu-0001', invalid);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('MENU_ITEM_WRONG_RESTAURANT');
  });
});
