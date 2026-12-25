import { createHmac, randomUUID } from 'node:crypto';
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

describe('Phase 4 payment webhook integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let pool: Pool;
  let redis: Redis;
  let app: FastifyInstance;
  let customerId: string;
  let restaurantActorId: string;
  let restaurantId: string;
  let menuItemId: string;
  let customerToken: string;
  let restaurantToken: string;
  let orderId: string;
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

  function token(id: string, role: ActorRole): string {
    return issueActorToken(app, env, { id, role });
  }

  async function createOrder(): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: 'Bearer ' + customerToken,
        'idempotency-key': 'phase4-' + randomUUID(),
      },
      payload: {
        restaurant_id: restaurantId,
        items: [{ menu_item_id: menuItemId, quantity: 1 }],
        delivery_address: {
          line1: '22 Example Street',
          city: 'Noida',
          postal_code: '201301',
          lat: 28.47,
          lng: 77.5,
        },
      },
    });
    expect(response.statusCode).toBe(201);
    orderId = response.json().id as string;
    return orderId;
  }

  function eventBody(
    id: string,
    type: 'payment.succeeded' | 'payment.failed',
    amount = 24900,
    currency?: string,
  ): string {
    return JSON.stringify({
      id,
      type,
      data: {
        order_id: orderId,
        amount,
        ...(currency ? { currency } : {}),
      },
    });
  }

  function signature(rawBody: string, timestamp = Math.floor(Date.now() / 1000)): string {
    const digest = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
      .update(String(timestamp) + '.', 'utf8')
      .update(Buffer.from(rawBody, 'utf8'))
      .digest('hex');
    return 't=' + timestamp + ',v1=' + digest;
  }

  function signatureForBytes(rawBody: Buffer, timestamp = Math.floor(Date.now() / 1000)): string {
    const digest = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
      .update(String(timestamp) + '.', 'utf8')
      .update(rawBody)
      .digest('hex');
    return 't=' + timestamp + ',v1=' + digest;
  }

  async function postRawWebhook(rawBody: Buffer, timestamp = Math.floor(Date.now() / 1000)) {
    return app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': signatureForBytes(rawBody, timestamp),
      },
      payload: rawBody,
    });
  }

  async function postWebhook(
    rawBody: string,
    timestamp = Math.floor(Date.now() / 1000),
    signedBody = rawBody,
  ) {
    return app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': signature(signedBody, timestamp),
      },
      payload: Buffer.from(rawBody, 'utf8'),
    });
  }

  async function getOrderPaymentStatus(): Promise<string> {
    const result = await pool.query<{ payment_status: string }>(
      'SELECT payment_status FROM orders WHERE id = $1',
      [orderId],
    );
    return result.rows[0]!.payment_status;
  }

  async function acceptOrder() {
    return app.inject({
      method: 'POST',
      url: '/api/orders/' + orderId + '/status',
      headers: { authorization: 'Bearer ' + restaurantToken },
      payload: { newStatus: 'ACCEPTED' },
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
    restaurantActorId = await createActor('restaurant');

    const restaurant = await pool.query<{ id: string }>(
      "INSERT INTO restaurants (actor_id, name, address_line1, city, lat, lng) VALUES ($1, 'Phase 4 Payment Test Restaurant', '10 Market Road', 'Noida', 28.47, 77.50) RETURNING id",
      [restaurantActorId],
    );
    restaurantId = restaurant.rows[0]!.id;

    const menuItem = await pool.query<{ id: string }>(
      "INSERT INTO menu_items (restaurant_id, name, price_minor, currency, is_available) VALUES ($1, 'Payment Test Meal', 24900, 'INR', TRUE) RETURNING id",
      [restaurantId],
    );
    menuItemId = menuItem.rows[0]!.id;

    customerToken = token(customerId, 'customer');
    restaurantToken = token(restaurantActorId, 'restaurant');
    await createOrder();
  });

  afterEach(async () => {
    if (actorIds.length === 0) return;

    await pool.query('DELETE FROM idempotency_keys WHERE actor_id = ANY($1::uuid[])', [actorIds]);
    await pool.query(
      'DELETE FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    await pool.query('DELETE FROM payments WHERE order_id = $1', [orderId]);
    await pool.query('DELETE FROM orders WHERE id = $1', [orderId]);
    await pool.query('DELETE FROM menu_items WHERE id = $1', [menuItemId]);
    await pool.query('DELETE FROM restaurants WHERE id = $1', [restaurantId]);
    await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [actorIds]);
  });

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
      redis ? closeRedisClient(redis) : Promise.resolve(),
    ]);
  });

  it('verifies raw bytes and applies a successful payment exactly once', async () => {
    const body = eventBody('evt_phase4_success_1', 'payment.succeeded', 24900, 'INR');
    const response = await postWebhook(body);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      received: true,
      duplicate: false,
      payment_status: 'SUCCEEDED',
    });
    expect(await getOrderPaymentStatus()).toBe('SUCCEEDED');

    const payments = await pool.query<{ amount_minor: number; currency: string; status: string }>(
      'SELECT amount_minor, currency, status FROM payments WHERE order_id = $1',
      [orderId],
    );
    expect(payments.rows).toEqual([{ amount_minor: 24900, currency: 'INR', status: 'SUCCEEDED' }]);

    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    const outbox = await pool.query(
      "SELECT id FROM outbox WHERE order_id = $1 AND event_type = 'payment.succeeded'",
      [orderId],
    );
    expect(events.rows).toEqual([{ provider_event_id: 'evt_phase4_success_1' }]);
    expect(outbox.rowCount).toBe(1);
  });

  it('replays the same event safely even when JSON whitespace changes', async () => {
    const body = eventBody('evt_phase4_replay_1', 'payment.succeeded', 24900);
    const replayBody = JSON.stringify(JSON.parse(body), null, 2);
    const first = await postWebhook(body);
    const second = await postWebhook(replayBody);

    expect(first.statusCode).toBe(200);
    expect(first.json().duplicate).toBe(false);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      received: true,
      duplicate: true,
      payment_status: 'SUCCEEDED',
    });

    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    const outbox = await pool.query(
      "SELECT id FROM outbox WHERE order_id = $1 AND event_type = 'payment.succeeded'",
      [orderId],
    );
    expect(events.rowCount).toBe(1);
    expect(outbox.rowCount).toBe(1);
  });

  it('rejects forged signatures, altered bodies and expired timestamps before parsing JSON', async () => {
    const body = eventBody('evt_phase4_signature_1', 'payment.succeeded');
    const forged = await app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': 't=' + Math.floor(Date.now() / 1000) + ',v1=' + '0'.repeat(64),
      },
      payload: Buffer.from(body, 'utf8'),
    });
    expect(forged.statusCode).toBe(401);
    expect(forged.json().error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    const altered = await postWebhook(body + ' ', Math.floor(Date.now() / 1000), body);
    expect(altered.statusCode).toBe(401);
    expect(altered.json().error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    const expiredTime = Math.floor(Date.now() / 1000) - env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS - 1;
    const expired = await postWebhook(body, expiredTime);
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error.code).toBe('WEBHOOK_TIMESTAMP_EXPIRED');

    const invalidJson = await postWebhook('{not json');
    expect(invalidJson.statusCode).toBe(400);
    expect(invalidJson.json().error.code).toBe('INVALID_WEBHOOK_JSON');

    const invalidUtf8 = await postRawWebhook(Buffer.from([0x7b, 0xff, 0x7d]));
    expect(invalidUtf8.statusCode).toBe(400);
    expect(invalidUtf8.json().error.code).toBe('INVALID_WEBHOOK_ENCODING');

    const invalidEvent = await postWebhook(
      JSON.stringify({
        id: 'evt_phase4_invalid_schema',
        type: 'payment.succeeded',
        data: { order_id: orderId, amount: 24900, unexpected: true },
      }),
    );
    expect(invalidEvent.statusCode).toBe(400);
    expect(invalidEvent.json().error.code).toBe('VALIDATION_ERROR');

    expect(await getOrderPaymentStatus()).toBe('PENDING');
    const payments = await pool.query('SELECT id FROM payments WHERE order_id = $1', [orderId]);
    expect(payments.rowCount).toBe(0);
  });

  it('rejects amount and currency mismatches without creating payment records', async () => {
    const wrongAmount = await postWebhook(
      eventBody('evt_phase4_wrong_amount', 'payment.succeeded', 24901),
    );
    expect(wrongAmount.statusCode).toBe(409);
    expect(wrongAmount.json().error.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    const wrongCurrency = await postWebhook(
      eventBody('evt_phase4_wrong_currency', 'payment.succeeded', 24900, 'USD'),
    );
    expect(wrongCurrency.statusCode).toBe(409);
    expect(wrongCurrency.json().error.code).toBe('PAYMENT_CURRENCY_MISMATCH');

    const payment = await pool.query('SELECT id FROM payments WHERE order_id = $1', [orderId]);
    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    expect(payment.rowCount).toBe(0);
    expect(events.rowCount).toBe(0);
  });

  it('keeps ACCEPTED blocked after failure and unlocks it only after a later success', async () => {
    const failed = await postWebhook(eventBody('evt_phase4_failed_1', 'payment.failed'));
    expect(failed.statusCode).toBe(200);
    expect(failed.json().payment_status).toBe('FAILED');

    const blocked = await acceptOrder();
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('PAYMENT_REQUIRED');

    const success = await postWebhook(eventBody('evt_phase4_recovered_1', 'payment.succeeded'));
    expect(success.statusCode).toBe(200);
    expect(success.json().payment_status).toBe('SUCCEEDED');

    const accepted = await acceptOrder();
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().status).toBe('ACCEPTED');

    const payment = await pool.query<{ status: string }>(
      'SELECT status FROM payments WHERE order_id = $1',
      [orderId],
    );
    expect(payment.rows[0]?.status).toBe('SUCCEEDED');
  });

  it('does not let a late failure event downgrade a successful payment', async () => {
    const success = await postWebhook(eventBody('evt_phase4_success_first', 'payment.succeeded'));
    const lateFailure = await postWebhook(eventBody('evt_phase4_failure_late', 'payment.failed'));

    expect(success.statusCode).toBe(200);
    expect(lateFailure.statusCode).toBe(200);
    expect(lateFailure.json().payment_status).toBe('SUCCEEDED');
    expect(await getOrderPaymentStatus()).toBe('SUCCEEDED');

    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    const outbox = await pool.query(
      "SELECT id FROM outbox WHERE order_id = $1 AND event_type LIKE 'payment.%'",
      [orderId],
    );
    expect(events.rowCount).toBe(2);
    expect(outbox.rowCount).toBe(1);
  });

  it('records a late success after cancellation without reopening the order', async () => {
    const cancelled = await app.inject({
      method: 'POST',
      url: '/api/orders/' + orderId + '/status',
      headers: { authorization: 'Bearer ' + restaurantToken },
      payload: { newStatus: 'CANCELLED' },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('CANCELLED');

    const success = await postWebhook(
      eventBody('evt_phase4_success_after_cancel', 'payment.succeeded'),
    );
    expect(success.statusCode).toBe(200);
    expect(success.json().payment_status).toBe('SUCCEEDED');

    const order = await pool.query<{ status: string; payment_status: string }>(
      'SELECT status, payment_status FROM orders WHERE id = $1',
      [orderId],
    );
    expect(order.rows[0]).toEqual({ status: 'CANCELLED', payment_status: 'SUCCEEDED' });

    const reconciliation = await pool.query<{ event_type: string }>(
      'SELECT event_type FROM outbox WHERE order_id = $1',
      [orderId],
    );
    expect(reconciliation.rows.map((row) => row.event_type)).toContain(
      'payment.succeeded_after_cancellation',
    );

    const attemptToAccept = await acceptOrder();
    expect(attemptToAccept.statusCode).toBe(409);
    expect(attemptToAccept.json().error.code).toBe('INVALID_ORDER_TRANSITION');
  });

  it('rejects reuse of an event ID with different event data', async () => {
    const first = await postWebhook(eventBody('evt_phase4_collision_1', 'payment.succeeded'));
    const collision = await postWebhook(eventBody('evt_phase4_collision_1', 'payment.failed'));

    expect(first.statusCode).toBe(200);
    expect(collision.statusCode).toBe(409);
    expect(collision.json().error.code).toBe('WEBHOOK_EVENT_ID_REUSED');

    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    expect(events.rowCount).toBe(1);
  });

  it('handles concurrent duplicate deliveries with one durable event and one outbox effect', async () => {
    const body = eventBody('evt_phase4_concurrent_1', 'payment.succeeded');
    const [first, second] = await Promise.all([postWebhook(body), postWebhook(body)]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect([first.json().duplicate, second.json().duplicate].sort()).toEqual([false, true]);

    const events = await pool.query(
      'SELECT provider_event_id FROM payment_webhook_events WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)',
      [orderId],
    );
    const outbox = await pool.query(
      "SELECT id FROM outbox WHERE order_id = $1 AND event_type LIKE 'payment.%'",
      [orderId],
    );
    expect(events.rowCount).toBe(1);
    expect(outbox.rowCount).toBe(1);
  });
});
