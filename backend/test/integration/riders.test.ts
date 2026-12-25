import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { issueActorToken } from '../../src/modules/auth/authentication.js';
import type { ActorRole } from '../../src/modules/auth/auth.types.js';
import { RidersRepository } from '../../src/modules/riders/riders.repository.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';

describe('Phase 5 rider location and presence integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let pool: Pool;
  let app: FastifyInstance;
  let riderId: string;
  let otherRiderId: string;
  let customerId: string;
  let adminId: string;
  let restaurantActorId: string;
  let restaurantId: string;
  let riderToken: string;
  let otherRiderToken: string;
  let customerToken: string;
  let adminToken: string;
  const actorIds: string[] = [];
  const orderIds: string[] = [];

  async function createActor(role: ActorRole): Promise<string> {
    const result = await pool.query<{ id: string }>(
      'INSERT INTO actors (actor_type) VALUES ($1) RETURNING id',
      [role],
    );
    const id = result.rows[0]!.id;
    actorIds.push(id);
    return id;
  }

  async function createRider(): Promise<string> {
    const id = await createActor('rider');
    await pool.query(
      `INSERT INTO riders (actor_id, capacity, location)
       VALUES ($1, 2, ST_SetSRID(ST_MakePoint(77.5, 28.47), 4326)::geography)`,
      [id],
    );
    return id;
  }

  async function createOrder(): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO orders
        (customer_id, restaurant_id, status, payment_status, total_minor, currency,
         delivery_latitude, delivery_longitude, delivery_address, version)
       VALUES ($1, $2, 'PLACED', 'PENDING', 1000, 'INR', 28.47, 77.5, '{}'::jsonb, 1)
       RETURNING id`,
      [customerId, restaurantId],
    );
    const id = result.rows[0]!.id;
    orderIds.push(id);
    return id;
  }

  function token(id: string, role: ActorRole): string {
    return issueActorToken(app, env, { id, role });
  }

  function updateLocation(
    id: string,
    auth: string,
    payload: Record<string, unknown> = { lat: 28.471, lng: 77.501 },
  ) {
    return app.inject({
      method: 'POST',
      url: `/api/riders/${id}/location`,
      headers: { authorization: `Bearer ${auth}` },
      payload,
    });
  }

  beforeAll(async () => {
    env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    app = await buildApp({ env, postgresPool: pool, logger: false });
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
         VALUES ($1, 'Phase 5 Test Restaurant', '10 Market Road', 'Noida', 28.47, 77.5)
         RETURNING id`,
        [restaurantActorId],
      )
    ).rows[0]!.id;
    riderId = await createRider();
    otherRiderId = await createRider();
    riderToken = token(riderId, 'rider');
    otherRiderToken = token(otherRiderId, 'rider');
    customerToken = token(customerId, 'customer');
    adminToken = token(adminId, 'admin');
  });

  afterEach(async () => {
    if (orderIds.length > 0) {
      await pool.query('DELETE FROM rider_offers WHERE order_id = ANY($1::uuid[])', [orderIds]);
      await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [orderIds]);
    }
    if (actorIds.length > 0) {
      await pool.query('DELETE FROM rider_offers WHERE rider_actor_id = ANY($1::uuid[])', [
        actorIds,
      ]);
      await pool.query('DELETE FROM riders WHERE actor_id = ANY($1::uuid[])', [actorIds]);
      if (restaurantId) {
        await pool.query('DELETE FROM restaurants WHERE id = $1', [restaurantId]);
      }
      await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [actorIds]);
    }
  });

  afterAll(async () => {
    await app?.close();
    if (pool) await closePostgresPool(pool);
  });

  it('stores a valid GPS sample and uses server receipt time for presence', async () => {
    const recordedAt = new Date(Date.now() - 1000).toISOString();
    const response = await updateLocation(riderId, riderToken, {
      lat: 28.471,
      lng: 77.501,
      heading: 92.5,
      speed_mps: 4.2,
      recorded_at: recordedAt,
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true });
    expect(response.json().location_recorded_at).toBeTruthy();
    expect(response.json().last_seen_at).toBeTruthy();

    const stored = await pool.query<{
      lat: number;
      lng: number;
      heading_degrees: number;
      speed_mps: number;
      is_recent: boolean;
    }>(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
              heading_degrees, speed_mps,
              last_seen_at >= NOW() - INTERVAL '5 seconds' AS is_recent
       FROM riders WHERE actor_id = $1`,
      [riderId],
    );
    expect(stored.rows[0]).toMatchObject({
      lat: 28.471,
      lng: 77.501,
      heading_degrees: 92.5,
      speed_mps: 4.2,
      is_recent: true,
    });
  });

  it('rejects stale, out-of-order and excessively future GPS samples without refreshing presence', async () => {
    const firstTimestamp = new Date(Date.now() - 5000).toISOString();
    const first = await updateLocation(riderId, riderToken, {
      lat: 28.471,
      lng: 77.501,
      recorded_at: firstTimestamp,
    });
    expect(first.statusCode).toBe(202);
    const firstPresence = await pool.query<{ last_seen_at: Date }>(
      'SELECT last_seen_at FROM riders WHERE actor_id = $1',
      [riderId],
    );
    const originalLastSeenAt = firstPresence.rows[0]!.last_seen_at.getTime();

    const outOfOrder = await updateLocation(riderId, riderToken, {
      lat: 28.472,
      lng: 77.502,
      recorded_at: new Date(Date.parse(firstTimestamp) - 1000).toISOString(),
    });
    expect(outOfOrder.statusCode).toBe(409);
    expect(outOfOrder.json().error.code).toBe('OUT_OF_ORDER_LOCATION');

    const stale = await updateLocation(riderId, riderToken, {
      lat: 28.472,
      lng: 77.502,
      recorded_at: new Date(Date.now() - 120_000).toISOString(),
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('STALE_LOCATION_UPDATE');

    const future = await updateLocation(riderId, riderToken, {
      lat: 28.472,
      lng: 77.502,
      recorded_at: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(future.statusCode).toBe(400);
    expect(future.json().error.code).toBe('FUTURE_LOCATION_TIMESTAMP');

    const stored = await pool.query<{ lat: number; last_seen_at: Date }>(
      `SELECT ST_Y(location::geometry) AS lat, last_seen_at
       FROM riders WHERE actor_id = $1`,
      [riderId],
    );
    expect(stored.rows[0]!.lat).toBe(28.471);
    expect(stored.rows[0]!.last_seen_at.getTime()).toBe(originalLastSeenAt);
  });

  it('validates coordinates and rejects unknown payload properties', async () => {
    const invalidLatitude = await updateLocation(riderId, riderToken, {
      lat: 91,
      lng: 77.5,
    });
    expect(invalidLatitude.statusCode).toBe(400);
    expect(invalidLatitude.json().error.code).toBe('VALIDATION_ERROR');

    const unknownProperty = await updateLocation(riderId, riderToken, {
      lat: 28.47,
      lng: 77.5,
      is_available: true,
    });
    expect(unknownProperty.statusCode).toBe(400);
    expect(unknownProperty.json().error.code).toBe('VALIDATION_ERROR');

    const invalidHeading = await updateLocation(riderId, riderToken, {
      lat: 28.47,
      lng: 77.5,
      heading: 360,
    });
    expect(invalidHeading.statusCode).toBe(400);
  });

  it('enforces rider ownership and permits explicit admin access', async () => {
    const crossRider = await updateLocation(otherRiderId, riderToken);
    expect(crossRider.statusCode).toBe(403);
    expect(crossRider.json().error.code).toBe('RESOURCE_FORBIDDEN');

    const customer = await updateLocation(riderId, customerToken);
    expect(customer.statusCode).toBe(403);
    expect(customer.json().error.code).toBe('FORBIDDEN_ROLE');

    const admin = await updateLocation(otherRiderId, adminToken, {
      lat: 28.472,
      lng: 77.502,
    });
    expect(admin.statusCode).toBe(202);

    const unauthenticated = await app.inject({
      method: 'POST',
      url: `/api/riders/${riderId}/location`,
      payload: { lat: 28.47, lng: 77.5 },
    });
    expect(unauthenticated.statusCode).toBe(401);
  });

  it('does not revive an inactive rider profile or actor', async () => {
    await pool.query('UPDATE riders SET is_active = FALSE WHERE actor_id = $1', [riderId]);
    const inactiveProfile = await updateLocation(riderId, adminToken);
    expect(inactiveProfile.statusCode).toBe(409);
    expect(inactiveProfile.json().error.code).toBe('RIDER_INACTIVE');

    await pool.query('UPDATE riders SET is_active = TRUE WHERE actor_id = $1', [riderId]);
    await pool.query('UPDATE actors SET is_active = FALSE WHERE id = $1', [riderId]);
    const inactiveActor = await updateLocation(riderId, adminToken);
    expect(inactiveActor.statusCode).toBe(409);
    expect(inactiveActor.json().error.code).toBe('RIDER_INACTIVE');
  });

  it('returns only unexpired pending offers in the exact evaluator response shape', async () => {
    const activeOrderId = await createOrder();
    const expiredOrderId = await createOrder();
    const acceptedOrderId = await createOrder();
    const activeOfferId = randomUUID();

    await pool.query(
      `INSERT INTO rider_offers
         (id, order_id, rider_actor_id, status, created_at, expires_at)
       VALUES
         ($1, $2, $3, 'PENDING', NOW(), NOW() + INTERVAL '5 minutes'),
         ($4, $5, $3, 'PENDING', NOW() - INTERVAL '2 minutes', NOW() - INTERVAL '1 minute'),
         ($6, $7, $3, 'ACCEPTED', NOW(), NOW() + INTERVAL '5 minutes')`,
      [
        activeOfferId,
        activeOrderId,
        riderId,
        randomUUID(),
        expiredOrderId,
        randomUUID(),
        acceptedOrderId,
      ],
    );

    const response = await app.inject({
      method: 'GET',
      url: `/api/riders/${riderId}/offers`,
      headers: { authorization: `Bearer ${riderToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      offers: [{ offer_id: activeOfferId, order_id: activeOrderId }],
    });
    expect(Object.keys(response.json()).sort()).toEqual(['offers']);
    expect(Object.keys(response.json().offers[0]).sort()).toEqual(['offer_id', 'order_id']);

    const forbidden = await app.inject({
      method: 'GET',
      url: `/api/riders/${otherRiderId}/offers`,
      headers: { authorization: `Bearer ${riderToken}` },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('finds nearby eligible riders with PostGIS and excludes stale, unavailable and full riders', async () => {
    const repository = new RidersRepository(pool);
    await updateLocation(riderId, riderToken, {
      lat: 28.47,
      lng: 77.5,
      recorded_at: new Date(Date.now() - 1000).toISOString(),
    });
    await updateLocation(otherRiderId, otherRiderToken, {
      lat: 28.4701,
      lng: 77.5001,
      recorded_at: new Date(Date.now() - 1000).toISOString(),
    });

    await pool.query('UPDATE riders SET active_load = 1, reserved_load = 1 WHERE actor_id = $1', [
      otherRiderId,
    ]);
    const fullExcluded = await repository.findEligibleRiders({
      lat: 28.47,
      lng: 77.5,
      radiusMeters: 1000,
      offlineAfterSeconds: 60,
    });
    expect(fullExcluded.map((rider) => rider.rider_actor_id)).toEqual([riderId]);

    await pool.query(
      `UPDATE riders
       SET active_load = 0, reserved_load = 0, last_seen_at = NOW() - INTERVAL '61 seconds'
       WHERE actor_id = $1`,
      [otherRiderId],
    );
    await pool.query('UPDATE riders SET active_load = 0, reserved_load = 0 WHERE actor_id = $1', [
      otherRiderId,
    ]);
    await pool.query('UPDATE actors SET is_active = FALSE WHERE id = $1', [otherRiderId]);
    const inactiveExcluded = await repository.findEligibleRiders({
      lat: 28.47,
      lng: 77.5,
      radiusMeters: 1000,
      offlineAfterSeconds: 60,
    });
    expect(inactiveExcluded.map((rider) => rider.rider_actor_id)).toEqual([riderId]);

    await pool.query('UPDATE actors SET is_active = TRUE WHERE id = $1', [otherRiderId]);
    await pool.query(
      `UPDATE riders
       SET last_seen_at = NOW() - INTERVAL '61 seconds'
       WHERE actor_id = $1`,
      [otherRiderId],
    );
    const staleExcluded = await repository.findEligibleRiders({
      lat: 28.47,
      lng: 77.5,
      radiusMeters: 1000,
      offlineAfterSeconds: 60,
    });
    expect(staleExcluded.map((rider) => rider.rider_actor_id)).toEqual([riderId]);

    const outsideRadius = await repository.findEligibleRiders({
      lat: 28.47,
      lng: 77.51,
      radiusMeters: 50,
      offlineAfterSeconds: 60,
    });
    expect(outsideRadius).toEqual([]);
  });
});
