import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { runMigrations } from '../../src/db/migrate.js';
import { OutboxPublisher } from '../../src/events/outbox-publisher.js';
import {
  createBullMqConnection,
  createDispatchQueue,
  createOfferExpiryQueue,
} from '../../src/events/queues.js';
import { issueActorToken } from '../../src/modules/auth/authentication.js';
import type { ActorRole } from '../../src/modules/auth/auth.types.js';
import { DispatchRepository } from '../../src/modules/dispatch/dispatch.repository.js';
import { closePostgresPool } from '../../src/plugins/postgres.js';
import { closeRedisClient, createRedisClient } from '../../src/plugins/redis.js';
import { recoverPendingDispatchWork } from '../../src/worker.js';
import { createDispatchWorker } from '../../src/workers/dispatch.worker.js';
import { createOfferExpiryWorker } from '../../src/workers/offer-expiry.worker.js';

describe('Phase 6 asynchronous dispatch and concurrency integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let adminPool: Pool;
  let pool: Pool;
  let testSchema: string;
  let redis: Redis;
  let bullConnection: Redis;
  let app: FastifyInstance;
  let dispatchRepo: DispatchRepository;

  let customerId: string;
  let restaurantActorId: string;
  let restaurantId: string;
  let menuItemId: string;
  let adminId: string;

  let customerToken: string;
  let restaurantToken: string;
  let adminToken: string;

  const actorIds: string[] = [];
  const orderIds: string[] = [];
  const restaurantIds: string[] = [];
  const menuItemIds: string[] = [];

  async function createActor(role: ActorRole, isActive = true): Promise<string> {
    const res = await pool.query<{ id: string }>(
      'INSERT INTO actors (actor_type, is_active) VALUES ($1, $2) RETURNING id',
      [role, isActive],
    );
    const id = res.rows[0]!.id;
    actorIds.push(id);
    return id;
  }

  async function createRider(
    opts: {
      capacity?: number;
      lat?: number;
      lng?: number;
      fresh?: boolean;
      isActive?: boolean;
      actorActive?: boolean;
      isAvailable?: boolean;
    } = {},
  ): Promise<{ id: string; token: string }> {
    const id = await createActor('rider', opts.actorActive ?? true);
    const lat = opts.lat ?? 28.471;
    const lng = opts.lng ?? 77.501;
    const lastSeenExpr = opts.fresh === false ? "NOW() - INTERVAL '120 seconds'" : 'NOW()';

    await pool.query(
      `INSERT INTO riders (actor_id, capacity, is_active, is_available, location, last_seen_at, location_recorded_at)
       VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, ${lastSeenExpr}, ${lastSeenExpr})`,
      [id, opts.capacity ?? 1, opts.isActive ?? true, opts.isAvailable ?? true, lng, lat],
    );
    return { id, token: issueActorToken(app, env, { id, role: 'rider' }) };
  }

  async function createReadyOrder(): Promise<string> {
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${customerToken}`, 'idempotency-key': randomUUID() },
      payload: {
        restaurant_id: restaurantId,
        items: [{ menu_item_id: menuItemId, quantity: 1 }],
        delivery_address: {
          line1: '22 Market Rd',
          city: 'Noida',
          postal_code: '201301',
          lat: 28.48,
          lng: 77.51,
        },
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const orderId = orderRes.json().id as string;
    orderIds.push(orderId);

    await pool.query("UPDATE orders SET payment_status = 'SUCCEEDED' WHERE id = $1", [orderId]);
    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { newStatus: 'ACCEPTED' },
    });
    expect(acceptRes.statusCode).toBe(200);

    const readyRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { newStatus: 'READY' },
    });
    expect(readyRes.statusCode).toBe(200);
    return orderId;
  }

  async function markOfferExpiredInDb(offerId: string): Promise<void> {
    // Preserve chk_rider_offer_expiry_after_creation (expires_at > created_at).
    await pool.query(
      `UPDATE rider_offers
       SET created_at = NOW() - INTERVAL '60 seconds',
           expires_at = NOW() - INTERVAL '1 second'
       WHERE id = $1`,
      [offerId],
    );
  }

  async function waitForCondition(
    predicate: () => Promise<boolean>,
    timeoutMs = 5000,
    pollMs = 25,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    throw new Error(`Condition not met within ${timeoutMs}ms`);
  }

  const dispatchInput = (orderId: string, ttlSeconds = 30) => ({
    orderId,
    radiusMeters: 5000,
    offlineAfterSeconds: 60,
    offerTtlSeconds: ttlSeconds,
    maxRetryDelaySeconds: 60,
    maxAttempts: 20,
  });

  beforeAll(async () => {
    env = {
      DATABASE_URL: process.env.DATABASE_URL,
      DB_POOL_MAX: Number(process.env.DB_POOL_MAX) || 20,
      DB_IDLE_TIMEOUT_MS: Number(process.env.DB_IDLE_TIMEOUT_MS) || 30000,
      DB_CONNECT_TIMEOUT_MS: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 5000,
      REDIS_URL: process.env.REDIS_URL,
      REDIS_CONNECT_TIMEOUT_MS: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 5000,
      REDIS_COMMAND_TIMEOUT_MS: Number(process.env.REDIS_COMMAND_TIMEOUT_MS) || 3000,
      HEALTH_CHECK_TIMEOUT_MS: Number(process.env.HEALTH_CHECK_TIMEOUT_MS) || 2000,
      SHUTDOWN_TIMEOUT_MS: Number(process.env.SHUTDOWN_TIMEOUT_MS) || 10000,
      JWT_SECRET: process.env.JWT_SECRET,
      JWT_ISSUER: process.env.JWT_ISSUER || 'tomato-live',
      JWT_AUDIENCE: process.env.JWT_AUDIENCE || 'tomato-live-api',
      JWT_TOKEN_TTL_SECONDS: Number(process.env.JWT_TOKEN_TTL_SECONDS) || 3600,
      PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
      PAYMENT_WEBHOOK_TOLERANCE_SECONDS: Number(process.env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS) || 300,
      EVAL_ENABLED: process.env.EVAL_ENABLED === 'true',
      EVAL_ALLOWED_IPS: process.env.EVAL_ALLOWED_IPS || '',
      TRUST_REQUEST_ID_HEADER: process.env.TRUST_REQUEST_ID_HEADER === 'true',
      DISPATCH_RADIUS_METERS: Number(process.env.DISPATCH_RADIUS_METERS) || 5000,
      OFFER_TTL_SECONDS: Number(process.env.OFFER_TTL_SECONDS) || 30,
      RIDER_OFFLINE_AFTER_SECONDS: Number(process.env.RIDER_OFFLINE_AFTER_SECONDS) || 60,
      LOCATION_HISTORY_RETENTION_DAYS: Number(process.env.LOCATION_HISTORY_RETENTION_DAYS) || 7,
      OUTBOX_POLL_INTERVAL_MS: Number(process.env.OUTBOX_POLL_INTERVAL_MS) || 500,
      OUTBOX_BATCH_SIZE: Number(process.env.OUTBOX_BATCH_SIZE) || 50,
      OUTBOX_CLAIM_LEASE_SECONDS: Number(process.env.OUTBOX_CLAIM_LEASE_SECONDS) || 30,
      DISPATCH_WORKER_CONCURRENCY: Number(process.env.DISPATCH_WORKER_CONCURRENCY) || 10,
      EXPIRY_WORKER_CONCURRENCY: Number(process.env.EXPIRY_WORKER_CONCURRENCY) || 10,
      DISPATCH_MAX_RETRY_DELAY_SECONDS: Number(process.env.DISPATCH_MAX_RETRY_DELAY_SECONDS) || 60,
      DISPATCH_MAX_ATTEMPTS: Number(process.env.DISPATCH_MAX_ATTEMPTS) || 20,
      FRONTEND_ORIGIN: process.env.FRONTEND_ORIGIN || 'http://localhost:3000',
    };
    adminPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 5,
    });

    testSchema = `dispatch_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await adminPool.query(`CREATE SCHEMA "${testSchema}"`);
    await runMigrations({ pool: adminPool, schema: testSchema });

    // Dedicated isolated pool so concurrent Vitest files never share riders/orders.
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      options: `-c search_path=${testSchema},public`,
    });

    redis = createRedisClient(env);
    bullConnection = createBullMqConnection(env);
    dispatchRepo = new DispatchRepository(pool);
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
    orderIds.length = 0;
    restaurantIds.length = 0;
    menuItemIds.length = 0;

    customerId = await createActor('customer');
    adminId = await createActor('admin');
    restaurantActorId = await createActor('restaurant');
    restaurantId = (
      await pool.query<{ id: string }>(
        `INSERT INTO restaurants (actor_id, name, address_line1, city, lat, lng)
         VALUES ($1, 'Phase 6 Dispatch Kitchen', '10 Market Rd', 'Noida', 28.47, 77.50)
         RETURNING id`,
        [restaurantActorId],
      )
    ).rows[0]!.id;
    restaurantIds.push(restaurantId);

    menuItemId = (
      await pool.query<{ id: string }>(
        `INSERT INTO menu_items (restaurant_id, name, price_minor, currency, is_available)
         VALUES ($1, 'Dispatch Meal', 19900, 'INR', TRUE)
         RETURNING id`,
        [restaurantId],
      )
    ).rows[0]!.id;
    menuItemIds.push(menuItemId);

    customerToken = issueActorToken(app, env, { id: customerId, role: 'customer' });
    restaurantToken = issueActorToken(app, env, { id: restaurantActorId, role: 'restaurant' });
    adminToken = issueActorToken(app, env, { id: adminId, role: 'admin' });
  });

  afterEach(async () => {
    try {
      // FK-safe cleanup order: idempotency_keys -> assignments -> offers -> dispatch_states -> outbox -> orders -> riders -> menu_items -> restaurants -> actors.
      if (actorIds.length > 0) {
        await pool.query('DELETE FROM idempotency_keys WHERE actor_id = ANY($1::uuid[])', [
          actorIds,
        ]);
      }
      if (orderIds.length > 0) {
        await pool.query(
          'DELETE FROM idempotency_keys WHERE associated_order_id = ANY($1::uuid[])',
          [orderIds],
        );
        await pool.query('DELETE FROM order_assignments WHERE order_id = ANY($1::uuid[])', [
          orderIds,
        ]);
        await pool.query('DELETE FROM rider_offers WHERE order_id = ANY($1::uuid[])', [orderIds]);
        await pool.query('DELETE FROM dispatch_states WHERE order_id = ANY($1::uuid[])', [orderIds]);
        await pool.query('DELETE FROM outbox WHERE order_id = ANY($1::uuid[])', [orderIds]);
        await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [orderIds]);
      }
      if (actorIds.length > 0) {
        await pool.query('DELETE FROM riders WHERE actor_id = ANY($1::uuid[])', [actorIds]);
        // Reset rider capacity state in case rider rows persist across schema boundaries.
        await pool.query(
          'UPDATE riders SET reserved_load = 0, active_load = 0, is_available = TRUE, is_active = TRUE WHERE actor_id = ANY($1::uuid[])',
          [actorIds],
        );
      }
      if (menuItemIds.length > 0) {
        await pool.query('DELETE FROM menu_items WHERE id = ANY($1::uuid[])', [menuItemIds]);
      }
      if (restaurantIds.length > 0) {
        await pool.query('DELETE FROM restaurants WHERE id = ANY($1::uuid[])', [restaurantIds]);
      }
      if (actorIds.length > 0) {
        await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [actorIds]);
      }
    } finally {
      actorIds.length = 0;
      orderIds.length = 0;
      restaurantIds.length = 0;
      menuItemIds.length = 0;
    }
  });

  afterAll(async () => {
    await app?.close();
    if (adminPool && testSchema) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
    }
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
      adminPool ? closePostgresPool(adminPool) : Promise.resolve(),
      redis ? closeRedisClient(redis) : Promise.resolve(),
      bullConnection
        ? bullConnection.quit().catch(() => bullConnection.disconnect())
        : Promise.resolve(),
    ]);
  });

  it('1-4: READY transition creates one outbox dispatch event, survives Redis outage, and tolerates duplicate publication', async () => {
    const orderId = await createReadyOrder();

    const readyOutbox = await pool.query<{ id: string }>(
      `SELECT id FROM outbox
       WHERE order_id = $1
         AND event_type = 'order.status.transition'
         AND payload->>'new_status' = 'READY'
         AND published_at IS NULL`,
      [orderId],
    );
    expect(readyOutbox.rowCount).toBe(1);

    const failingQueue = { add: vi.fn().mockRejectedValue(new Error('Redis outage')) };
    const failingPublisher = new OutboxPublisher({
      pool,
      dispatchQueue: failingQueue as never,
    });
    const failedStats = await failingPublisher.pollOnce();
    expect(failedStats.failedCount).toBeGreaterThanOrEqual(1);

    const stillUnpublished = await pool.query<{ id: string }>(
      'SELECT id FROM outbox WHERE id = $1 AND published_at IS NULL',
      [readyOutbox.rows[0]!.id],
    );
    expect(stillUnpublished.rowCount).toBe(1);

    await pool.query('UPDATE outbox SET locked_until = NULL WHERE order_id = $1', [orderId]);

    const dispatchQueue = createDispatchQueue(bullConnection);
    try {
      const publisher = new OutboxPublisher({ pool, dispatchQueue });
      const okStats = await publisher.pollOnce();
      expect(okStats.publishedCount).toBeGreaterThanOrEqual(1);

      const replayStats = await publisher.pollOnce();
      expect(replayStats.claimedCount).toBe(0);
    } finally {
      await dispatchQueue.obliterate({ force: true });
      await dispatchQueue.close();
    }
  });

  it('5: two workers processing the same READY order create at most one pending offer and reserve capacity once', async () => {
    const orderId = await createReadyOrder();
    const rider = await createRider({ capacity: 2 });

    const [res1, res2] = await Promise.all([
      dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId)),
      dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId)),
    ]);

    const offeredCount = [res1, res2].filter((r) => r.outcome === 'offered').length;
    expect(offeredCount).toBe(1);

    const offers = await pool.query(
      'SELECT id FROM rider_offers WHERE order_id = $1 AND status = $2',
      [orderId, 'PENDING'],
    );
    expect(offers.rowCount).toBe(1);

    const riderRow = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider.id],
    );
    expect(riderRow.rows[0]).toEqual({ reserved_load: 1, active_load: 0 });
  });

  it('6: two independent connections competing for the final rider capacity slot never exceed capacity', async () => {
    const order1 = await createReadyOrder();
    const order2 = await createReadyOrder();
    const rider = await createRider({ capacity: 1 });

    // Create two genuinely independent single-connection pools with a synchronization barrier.
    const pool1 = new Pool({
      connectionString: env.DATABASE_URL,
      max: 1,
      options: `-c search_path=${testSchema},public`,
    });
    const pool2 = new Pool({
      connectionString: env.DATABASE_URL,
      max: 1,
      options: `-c search_path=${testSchema},public`,
    });

    try {
      const repo1 = new DispatchRepository(pool1);
      const repo2 = new DispatchRepository(pool2);

      let releaseBarrier!: () => void;
      const barrier = new Promise<void>((resolve) => {
        releaseBarrier = resolve;
      });

      const p1 = barrier.then(() => repo1.attemptDispatchForOrder(dispatchInput(order1)));
      const p2 = barrier.then(() => repo2.attemptDispatchForOrder(dispatchInput(order2)));
      releaseBarrier();

      const [r1, r2] = await Promise.all([p1, p2]);
      const offered = [r1, r2].filter((r) => r.outcome === 'offered');
      expect(offered).toHaveLength(1);

      const riderRow = await pool.query<{ reserved_load: number; active_load: number }>(
        'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
        [rider.id],
      );
      expect(riderRow.rows[0]!.reserved_load + riderRow.rows[0]!.active_load).toBe(1);
    } finally {
      await Promise.allSettled([closePostgresPool(pool1), closePostgresPool(pool2)]);
    }
  });

  it('7-10: concurrent accept vs expiry, late accept, duplicate accept, and duplicate expiry preserve invariants', async () => {
    // 7. Concurrent accept vs expiry on expired offer -> accept fails with 409, expiry succeeds once
    const order1 = await createReadyOrder();
    const rider1 = await createRider({ capacity: 1 });
    const d1 = await dispatchRepo.attemptDispatchForOrder(dispatchInput(order1, 30));
    expect(d1.outcome).toBe('offered');
    if (d1.outcome !== 'offered') throw new Error('Expected offer');

    await markOfferExpiredInDb(d1.offer.offerId);

    const [acceptLateRes, expireRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/riders/${rider1.id}/offers/${d1.offer.offerId}/accept`,
        headers: { authorization: `Bearer ${rider1.token}` },
      }),
      dispatchRepo.expireOfferIfPending(d1.offer.offerId),
    ]);
    expect(acceptLateRes.statusCode).toBe(409);
    expect(acceptLateRes.json().error.code).toBe('OFFER_EXPIRED');
    expect(expireRes.expired).toBe(true);

    // 10. Duplicate expiry cannot double-release reservation
    const expireReplay = await dispatchRepo.expireOfferIfPending(d1.offer.offerId);
    expect(expireReplay.expired).toBe(false);
    const r1Load = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider1.id],
    );
    expect(r1Load.rows[0]).toEqual({ reserved_load: 0, active_load: 0 });

    // 8. Late accept fails even when expiry job has NOT executed yet
    const order2 = await createReadyOrder();
    const rider2 = await createRider({ capacity: 1 });
    const d2 = await dispatchRepo.attemptDispatchForOrder(dispatchInput(order2, 30));
    if (d2.outcome !== 'offered') throw new Error('Expected offer');
    await markOfferExpiredInDb(d2.offer.offerId);

    const lateNoWorker = await app.inject({
      method: 'POST',
      url: `/api/riders/${rider2.id}/offers/${d2.offer.offerId}/accept`,
      headers: { authorization: `Bearer ${rider2.token}` },
    });
    expect(lateNoWorker.statusCode).toBe(409);
    expect(lateNoWorker.json().error.code).toBe('OFFER_EXPIRED');

    // 9 & 15. Duplicate accept cannot duplicate assignment, and accepted offer is never expired
    const order3 = await createReadyOrder();
    const rider3 = await createRider({ capacity: 2 });
    const d3 = await dispatchRepo.attemptDispatchForOrder(dispatchInput(order3, 30));
    if (d3.outcome !== 'offered') throw new Error('Expected offer');

    const [a1, a2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/riders/${rider3.id}/offers/${d3.offer.offerId}/accept`,
        headers: { authorization: `Bearer ${rider3.token}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/riders/${rider3.id}/offers/${d3.offer.offerId}/accept`,
        headers: { authorization: `Bearer ${rider3.token}` },
      }),
    ]);
    expect([a1.statusCode, a2.statusCode].sort()).toEqual([200, 409]);

    const expireAccepted = await dispatchRepo.expireOfferIfPending(d3.offer.offerId);
    expect(expireAccepted.expired).toBe(false);

    const assignments = await pool.query('SELECT id FROM order_assignments WHERE order_id = $1', [
      order3,
    ]);
    expect(assignments.rowCount).toBe(1);
    const r3Load = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider3.id],
    );
    expect(r3Load.rows[0]).toEqual({ reserved_load: 0, active_load: 1 });
  });

  it('11-12: skips offline or inactive riders during candidate selection and reservation', async () => {
    const orderId = await createReadyOrder();
    await createRider({ fresh: false });
    await createRider({ isActive: false });
    await createRider({ actorActive: false });

    const res = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    expect(res.outcome).toBe('retry_scheduled');
  });

  it('13-14: order cancellation races with offer creation and offer acceptance release reservations safely', async () => {
    const order1 = await createReadyOrder();
    const rider1 = await createRider({ capacity: 1 });

    await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/orders/${order1}/status`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { newStatus: 'CANCELLED' },
      }),
      dispatchRepo.attemptDispatchForOrder(dispatchInput(order1)),
    ]);

    const order1Row = await pool.query<{ status: string }>(
      'SELECT status FROM orders WHERE id = $1',
      [order1],
    );
    expect(order1Row.rows[0]?.status).toBe('CANCELLED');
    const r1Load = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider1.id],
    );
    expect(r1Load.rows[0]).toEqual({ reserved_load: 0, active_load: 0 });

    // Cancel racing with accept
    const order2 = await createReadyOrder();
    const rider2 = await createRider({ capacity: 1 });
    const d2 = await dispatchRepo.attemptDispatchForOrder(dispatchInput(order2));
    if (d2.outcome !== 'offered') throw new Error('Expected offer');
    expect(d2.offer.riderId).toBe(rider2.id);

    const [cancelRes, acceptRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/orders/${order2}/status`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { newStatus: 'CANCELLED' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/riders/${rider2.id}/offers/${d2.offer.offerId}/accept`,
        headers: { authorization: `Bearer ${rider2.token}` },
      }),
    ]);
    expect(cancelRes.statusCode).toBe(200);
    expect([200, 409]).toContain(acceptRes.statusCode);

    const r2Load = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider2.id],
    );
    expect(r2Load.rows[0]).toEqual({ reserved_load: 0, active_load: 0 });
  });

  it('16-17: excludes expired rider, rehydrates unexpired & expired pending offers, and durably routes expiry progression via outbox', async () => {
    const orderId = await createReadyOrder();
    const closerRider = await createRider({ lat: 28.4701, lng: 77.5001 });
    const backupRider = await createRider({ lat: 28.475, lng: 77.505 });

    const firstOffer = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    if (firstOffer.outcome !== 'offered') throw new Error('Expected first offer');
    expect(firstOffer.offer.riderId).toBe(closerRider.id);

    // Worker restart recovery while offer is still unexpired rehydrates expiry job
    const dispatchQueue = createDispatchQueue(bullConnection);
    const offerExpiryQueue = createOfferExpiryQueue(bullConnection);
    try {
      const recoveredBeforeExpiry = await recoverPendingDispatchWork({
        dispatchRepository: dispatchRepo,
        dispatchQueue,
        offerExpiryQueue,
      });
      expect(recoveredBeforeExpiry.recoveredOffers).toBe(1);
      const job = await offerExpiryQueue.getJob(`expire_${firstOffer.offer.offerId}`);
      expect(job).toBeDefined();

      // Simulate expiry and verify durable order.offer.expired outbox progression
      await markOfferExpiredInDb(firstOffer.offer.offerId);
      const expired = await dispatchRepo.expireOfferIfPending(firstOffer.offer.offerId);
      expect(expired.expired).toBe(true);

      const expiredOutbox = await pool.query<{ payload: { order_still_ready: boolean } }>(
        `SELECT payload FROM outbox WHERE order_id = $1 AND event_type = 'order.offer.expired'`,
        [orderId],
      );
      expect(expiredOutbox.rows[0]?.payload.order_still_ready).toBe(true);

      // OutboxPublisher routes order.offer.expired to dispatchQueue even if Redis was previously down
      const publisher = new OutboxPublisher({ pool, dispatchQueue });
      const pubStats = await publisher.pollOnce();
      expect(pubStats.publishedCount).toBeGreaterThanOrEqual(1);

      const progJob = await dispatchQueue.getJob(
        `dispatch_${orderId}_after_${firstOffer.offer.offerId}`,
      );
      expect(progJob).toBeDefined();

      // Next attempt excludes closerRider and offers to backupRider
      const secondOffer = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
      if (secondOffer.outcome !== 'offered') throw new Error('Expected second offer');
      expect(secondOffer.offer.riderId).toBe(backupRider.id);
    } finally {
      await dispatchQueue.obliterate({ force: true });
      await offerExpiryQueue.obliterate({ force: true });
      await Promise.all([dispatchQueue.close(), offerExpiryQueue.close()]);
    }
  });

  it('18-20: assigned rider picks up and delivers order, releases capacity, and unrelated rider is rejected', async () => {
    const orderId = await createReadyOrder();
    const assignedRider = await createRider({ capacity: 1 });
    const unrelatedRider = await createRider({ capacity: 1, lat: 28.49, lng: 77.52 });

    const d = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    if (d.outcome !== 'offered') throw new Error('Expected offer');

    const wrongAccept = await app.inject({
      method: 'POST',
      url: `/api/riders/${assignedRider.id}/offers/${d.offer.offerId}/accept`,
      headers: { authorization: `Bearer ${unrelatedRider.token}` },
    });
    expect(wrongAccept.statusCode).toBe(403);

    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/riders/${assignedRider.id}/offers/${d.offer.offerId}/accept`,
      headers: { authorization: `Bearer ${assignedRider.token}` },
    });
    expect(acceptRes.statusCode).toBe(200);

    const wrongPickup = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${unrelatedRider.token}` },
      payload: { newStatus: 'PICKED_UP' },
    });
    expect(wrongPickup.statusCode).toBe(403);

    const pickup = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${assignedRider.token}` },
      payload: { newStatus: 'PICKED_UP' },
    });
    expect(pickup.statusCode).toBe(200);
    expect(pickup.json().status).toBe('PICKED_UP');

    const deliver = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${assignedRider.token}` },
      payload: { newStatus: 'DELIVERED' },
    });
    expect(deliver.statusCode).toBe(200);
    expect(deliver.json().status).toBe('DELIVERED');

    const deliverReplay = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${assignedRider.token}` },
      payload: { newStatus: 'DELIVERED' },
    });
    expect(deliverReplay.statusCode).toBe(200);

    const finalLoad = await pool.query<{ active_load: number; reserved_load: number }>(
      'SELECT active_load, reserved_load FROM riders WHERE actor_id = $1',
      [assignedRider.id],
    );
    expect(finalLoad.rows[0]).toEqual({ active_load: 0, reserved_load: 0 });
  });

  it('21: real BullMQ worker pipeline executes READY -> offer -> accept -> pickup -> delivery end-to-end', async () => {
    const orderId = await createReadyOrder();
    const rider = await createRider({ capacity: 1 });

    const qConn = createBullMqConnection(env);
    const dispatchWorkerConn = createBullMqConnection(env);
    const expiryWorkerConn = createBullMqConnection(env);
    const dispatchQueue = createDispatchQueue(qConn);
    const offerExpiryQueue = createOfferExpiryQueue(qConn);

    const publisher = new OutboxPublisher({
      pool,
      dispatchQueue,
      pollIntervalMs: 50,
    });
    const { worker: dispatchWorker } = createDispatchWorker({
      connection: dispatchWorkerConn,
      dispatchRepository: dispatchRepo,
      dispatchQueue,
      offerExpiryQueue,
      concurrency: 2,
      radiusMeters: 5000,
      offlineAfterSeconds: 60,
      offerTtlSeconds: 30,
      maxRetryDelaySeconds: 60,
      maxAttempts: 10,
    });
    const { worker: expiryWorker } = createOfferExpiryWorker({
      connection: expiryWorkerConn,
      dispatchRepository: dispatchRepo,
      dispatchQueue,
      concurrency: 2,
    });

    try {
      await publisher.pollOnce();

      await waitForCondition(async () => {
        const res = await app.inject({
          method: 'GET',
          url: `/api/riders/${rider.id}/offers`,
          headers: { authorization: `Bearer ${rider.token}` },
        });
        return res.statusCode === 200 && res.json().offers.length === 1;
      });

      const offersRes = await app.inject({
        method: 'GET',
        url: `/api/riders/${rider.id}/offers`,
        headers: { authorization: `Bearer ${rider.token}` },
      });
      const offerId = offersRes.json().offers[0].offer_id as string;

      const acceptRes = await app.inject({
        method: 'POST',
        url: `/api/riders/${rider.id}/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${rider.token}` },
      });
      expect(acceptRes.statusCode).toBe(200);

      const pickupRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/status`,
        headers: { authorization: `Bearer ${rider.token}` },
        payload: { newStatus: 'PICKED_UP' },
      });
      expect(pickupRes.statusCode).toBe(200);

      const deliverRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/status`,
        headers: { authorization: `Bearer ${rider.token}` },
        payload: { newStatus: 'DELIVERED' },
      });
      expect(deliverRes.statusCode).toBe(200);

      const finalLoad = await pool.query<{ active_load: number; reserved_load: number }>(
        'SELECT active_load, reserved_load FROM riders WHERE actor_id = $1',
        [rider.id],
      );
      expect(finalLoad.rows[0]).toEqual({ active_load: 0, reserved_load: 0 });
    } finally {
      await publisher.stop();
      await Promise.allSettled([dispatchWorker.close(), expiryWorker.close()]);
      await dispatchQueue.obliterate({ force: true });
      await offerExpiryQueue.obliterate({ force: true });
      await Promise.allSettled([dispatchQueue.close(), offerExpiryQueue.close()]);
      await Promise.allSettled([
        qConn.quit().catch(() => qConn.disconnect()),
        dispatchWorkerConn.quit().catch(() => dispatchWorkerConn.disconnect()),
        expiryWorkerConn.quit().catch(() => expiryWorkerConn.disconnect()),
      ]);
    }
  });
});
