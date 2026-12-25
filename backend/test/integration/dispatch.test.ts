import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { OutboxPublisher } from '../../src/events/outbox-publisher.js';
import {
  createBullMqConnection,
  createDispatchQueue,
  createOfferExpiryQueue,
} from '../../src/events/queues.js';
import { issueActorToken } from '../../src/modules/auth/authentication.js';
import type { ActorRole } from '../../src/modules/auth/auth.types.js';
import { DispatchRepository } from '../../src/modules/dispatch/dispatch.repository.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';
import { closeRedisClient, createRedisClient } from '../../src/plugins/redis.js';
import { recoverPendingDispatchWork } from '../../src/worker.js';

describe('Phase 6 asynchronous dispatch and concurrency integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let pool: Pool;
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

  const dispatchInput = (orderId: string, ttlSeconds = 30) => ({
    orderId,
    radiusMeters: 5000,
    offlineAfterSeconds: 60,
    offerTtlSeconds: ttlSeconds,
    maxRetryDelaySeconds: 60,
    maxAttempts: 20,
  });

  beforeAll(async () => {
    env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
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
    menuItemId = (
      await pool.query<{ id: string }>(
        `INSERT INTO menu_items (restaurant_id, name, price_minor, currency, is_available)
         VALUES ($1, 'Dispatch Meal', 19900, 'INR', TRUE)
         RETURNING id`,
        [restaurantId],
      )
    ).rows[0]!.id;

    customerToken = issueActorToken(app, env, { id: customerId, role: 'customer' });
    restaurantToken = issueActorToken(app, env, { id: restaurantActorId, role: 'restaurant' });
    adminToken = issueActorToken(app, env, { id: adminId, role: 'admin' });
  });

  afterEach(async () => {
    if (orderIds.length > 0) {
      await pool.query('DELETE FROM order_assignments WHERE order_id = ANY($1::uuid[])', [
        orderIds,
      ]);
      await pool.query('DELETE FROM rider_offers WHERE order_id = ANY($1::uuid[])', [orderIds]);
      await pool.query('DELETE FROM dispatch_states WHERE order_id = ANY($1::uuid[])', [orderIds]);
      await pool.query('DELETE FROM outbox WHERE order_id = ANY($1::uuid[])', [orderIds]);
      await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [orderIds]);
    }
    if (actorIds.length > 0) {
      await pool.query('DELETE FROM idempotency_keys WHERE actor_id = ANY($1::uuid[])', [actorIds]);
      await pool.query('DELETE FROM riders WHERE actor_id = ANY($1::uuid[])', [actorIds]);
    }
    if (menuItemId) {
      await pool.query('DELETE FROM menu_items WHERE id = $1', [menuItemId]);
    }
    if (restaurantId) {
      await pool.query('DELETE FROM restaurants WHERE id = $1', [restaurantId]);
    }
    if (actorIds.length > 0) {
      await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [actorIds]);
    }
  });

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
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

    // Clear backoff lease to simulate lease expiry after Redis recovery
    await pool.query('UPDATE outbox SET locked_until = NULL WHERE order_id = $1', [orderId]);

    const dispatchQueue = createDispatchQueue(bullConnection);
    const publisher = new OutboxPublisher({ pool, dispatchQueue });
    const okStats = await publisher.pollOnce();
    expect(okStats.publishedCount).toBeGreaterThanOrEqual(1);

    // Duplicate poll is a safe no-op
    const replayStats = await publisher.pollOnce();
    expect(replayStats.claimedCount).toBe(0);

    await dispatchQueue.obliterate({ force: true });
    await dispatchQueue.close();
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

  it('6: two orders competing for the final rider capacity slot never exceed capacity', async () => {
    const order1 = await createReadyOrder();
    const order2 = await createReadyOrder();
    const rider = await createRider({ capacity: 1 });

    const [r1, r2] = await Promise.all([
      dispatchRepo.attemptDispatchForOrder(dispatchInput(order1)),
      dispatchRepo.attemptDispatchForOrder(dispatchInput(order2)),
    ]);

    const offered = [r1, r2].filter((r) => r.outcome === 'offered');
    expect(offered).toHaveLength(1);

    const riderRow = await pool.query<{ reserved_load: number; active_load: number }>(
      'SELECT reserved_load, active_load FROM riders WHERE actor_id = $1',
      [rider.id],
    );
    expect(riderRow.rows[0]!.reserved_load + riderRow.rows[0]!.active_load).toBeLessThanOrEqual(1);
    expect(riderRow.rows[0]!.reserved_load).toBe(1);
  });

  it('7-10: concurrent accept vs expiry, late accept, duplicate accept, and duplicate expiry preserve invariants', async () => {
    // 7. Concurrent accept vs expiry on expired offer -> expiry wins or accept fails with 409, never both
    const order1 = await createReadyOrder();
    const rider1 = await createRider({ capacity: 1 });
    const d1 = await dispatchRepo.attemptDispatchForOrder(dispatchInput(order1, 30));
    expect(d1.outcome).toBe('offered');
    if (d1.outcome !== 'offered') throw new Error('Expected offer');

    await pool.query(
      "UPDATE rider_offers SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [d1.offer.offerId],
    );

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
    await pool.query(
      "UPDATE rider_offers SET expires_at = NOW() - INTERVAL '2 seconds' WHERE id = $1",
      [d2.offer.offerId],
    );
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
    const statuses = [a1.statusCode, a2.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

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

  it('16-17: excludes expired rider in current cycle and recovers pending work on worker restart', async () => {
    const orderId = await createReadyOrder();
    const closerRider = await createRider({ lat: 28.4701, lng: 77.5001 });
    const backupRider = await createRider({ lat: 28.475, lng: 77.505 });

    const firstOffer = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    if (firstOffer.outcome !== 'offered') throw new Error('Expected first offer');
    expect(firstOffer.offer.riderId).toBe(closerRider.id);

    await pool.query(
      "UPDATE rider_offers SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [firstOffer.offer.offerId],
    );
    const expired = await dispatchRepo.expireOfferIfPending(firstOffer.offer.offerId);
    expect(expired.expired).toBe(true);

    // Next attempt excludes closerRider and offers to backupRider
    const secondOffer = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    if (secondOffer.outcome !== 'offered') throw new Error('Expected second offer');
    expect(secondOffer.offer.riderId).toBe(backupRider.id);

    // Worker restart recovery finds expired offers and searching READY orders
    await pool.query(
      "UPDATE rider_offers SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [secondOffer.offer.offerId],
    );
    const dispatchQueue = createDispatchQueue(bullConnection);
    const offerExpiryQueue = createOfferExpiryQueue(bullConnection);
    const recovered = await recoverPendingDispatchWork({
      dispatchRepository: dispatchRepo,
      dispatchQueue,
      offerExpiryQueue,
    });
    expect(recovered.recoveredOffers).toBeGreaterThanOrEqual(1);

    await dispatchQueue.obliterate({ force: true });
    await offerExpiryQueue.obliterate({ force: true });
    await Promise.all([dispatchQueue.close(), offerExpiryQueue.close()]);
  });

  it('18-20: assigned rider picks up and delivers order, releases capacity, and unrelated rider is rejected', async () => {
    const orderId = await createReadyOrder();
    const assignedRider = await createRider({ capacity: 1 });
    const unrelatedRider = await createRider({ capacity: 1, lat: 28.49, lng: 77.52 });

    const d = await dispatchRepo.attemptDispatchForOrder(dispatchInput(orderId));
    if (d.outcome !== 'offered') throw new Error('Expected offer');

    // Unrelated rider cannot accept another rider's offer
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

    // Unrelated rider cannot pick up
    const wrongPickup = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${unrelatedRider.token}` },
      payload: { newStatus: 'PICKED_UP' },
    });
    expect(wrongPickup.statusCode).toBe(403);

    // Assigned rider picks up and delivers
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

    // Duplicate delivery transition is a safe no-op and does not underflow active_load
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
});
