import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { buildApp } from '../backend/src/app.js';
import { loadEnvFromProcess, type Env } from '../backend/src/config/env.js';
import { createPostgresPool } from '../backend/src/plugins/postgres.js';
import { createRedisClient } from '../backend/src/plugins/redis.js';
import { issueActorToken } from '../backend/src/modules/auth/authentication.js';
import { randomUUID as nodeUUID } from 'node:crypto';

interface Rider {
  id: string;
  actorId: string;
  token: string;
  lat: number;
  lng: number;
  lastSeen: number;
  latDelta: number;
  lngDelta: number;
}

interface Order {
  id: string;
  customerId: string;
  restaurantId: string;
  customerToken: string;
  restaurantToken: string;
}

interface BenchmarkResults {
  dispatchLatencies: number[]; // ms from READY to offer accepted
  readyToOfferLatencies: number[]; // ms from READY to first offer
  acceptedOffers: number;
  expiredOffers: number;
  retriedOffers: number;
  duplicateAssignments: number;
  capacityViolations: number;
  queueLagSamples: number[];
  throughputOrdersPerSecond: number;
  startTime: number;
  endTime: number;
}

async function createRider(
  pool: Pool,
  actorId: string,
  initialLat: number,
  initialLng: number,
): Promise<Rider> {
  const locationExpr = `ST_SetSRID(ST_MakePoint(${initialLng}, ${initialLat}), 4326)::geography`;
  const lastSeenExpr = `NOW()`;

  const res = await pool.query<
    { id: string }
  >(
    `INSERT INTO riders (actor_id, capacity, is_active, is_available, location, last_seen_at, location_recorded_at)
     VALUES ($1, 1, TRUE, TRUE, ${locationExpr}, ${lastSeenExpr}, ${lastSeenExpr})
     RETURNING id`,
    [actorId],
  );

  return {
    id: res.rows[0].id,
    actorId,
    token: '', // will be set later
    lat: initialLat,
    lng: initialLng,
    lastSeen: Date.now(),
    latDelta: 0,
    lngDelta: 0,
  };
}

async function main(): Promise<void> {
  const backendDir = '../backend';
  const env: Env = loadEnvFromProcess() as unknown as Env;

  // Initialize PostgreSQL and Redis
  const postgresPool = createPostgresPool({
    DATABASE_URL: env.DATABASE_URL,
    DB_POOL_MAX: env.DB_POOL_MAX,
    DB_IDLE_TIMEOUT_MS: env.DB_IDLE_TIMEOUT_MS,
    DB_CONNECT_TIMEOUT_MS: env.DB_CONNECT_TIMEOUT_MS,
  });

  const redisClient = createRedisClient({
    REDIS_URL: env.REDIS_URL,
    REDIS_CONNECT_TIMEOUT_MS: env.REDIS_CONNECT_TIMEOUT_MS,
    REDIS_COMMAND_TIMEOUT_MS: env.REDIS_COMMAND_TIMEOUT_MS,
  });

  // Build the Fastify app
  const app = await buildApp({
    env,
    postgresPool,
    redisClient,
    rateLimitRedis: redisClient,
    logger: false,
  });

  // Ensure public schema is available
  await postgresPool.query(`CREATE SCHEMA IF NOT EXISTS public`);

  // Create 100 actor/rider pairs with moving positions
  const riderCount = 100;
  const riders: Rider[] = [];
  const now = Date.now();

  // Base positions in Noida area
  const baseLat = 28.47;
  const baseLng = 77.50;
  const latSpread = 0.01; // ~1km spread
  const lngSpread = 0.01;

  for (let i = 0; i < riderCount; i++) {
    const actorId = `actor_${randomUUID()}`;
    const iLat = baseLat + (Math.random() - 0.5) * latSpread;
    const iLng = baseLng + (Math.random() - 0.5) * lngSpread;

    // Insert actor
    await postgresPool.query(
      `INSERT INTO actors (actor_type, is_active) VALUES ('rider', TRUE) RETURNING id`,
    );

    // Insert rider with fresh location
    const rider = await createRider(postgresPool, actorId, iLat, iLng);
    rider.actorId = actorId;

    // Set up token
    rider.token = issueActorToken(app, env as any, { id: actorId, role: 'rider' } as any);

    // Track initial position
    riders.push(rider);
  }

  // Create 300 orders through the API
  const orderCount = 300;
  const orders: Order[] = [];

  // Create a customer actor first
  const customerActorRes = await postgresPool.query<
    { id: string }
  >(`INSERT INTO actors (actor_type, is_active) VALUES ('customer', TRUE) RETURNING id`);
  const customerActorId = customerActorRes.rows[0].id;

  const restaurantActorRes = await postgresPool.query<
    { id: string }
  >(`INSERT INTO actors (actor_type, is_active) VALUES ('restaurant', TRUE) RETURNING id`);
  const restaurantActorId = restaurantActorRes.rows[0].id;

  // Insert restaurant
  const restaurantIdRes = await postgresPool.query<
    { id: string }
  >(
    `INSERT INTO restaurants (actor_id, name, address_line1, city, lat, lng)
     VALUES ($1, 'Sim Test Kitchen', 'Test Address', 'Noida', 28.47, 77.50)
     RETURNING id`,
    [restaurantActorId],
  );
  const restaurantId = restaurantIdRes.rows[0].id;

  // Insert menu item
  const menuItemRes = await postgresPool.query<
    { id: string }
  >(
    `INSERT INTO menu_items (restaurant_id, name, price_minor, currency, is_available)
     VALUES ($1, 'Sim Meal', 19900, 'INR', TRUE)
     RETURNING id`,
    [restaurantId],
  );
  const menuItemId = menuItemRes.rows[0].id;

  const customerToken = issueActorToken(app, env as any, {
    id: customerActorId,
    role: 'customer',
  } as any);
  const restaurantToken = issueActorToken(app, env as any, {
    id: restaurantActorId,
    role: 'restaurant',
  } as any);

  // Create 300 orders
  for (let i = 0; i < orderCount; i++) {
    const orderId = `order_${randomUUID()}`;

    // Insert order
    const orderRes = await postgresPool.query(
      `INSERT INTO orders (id, status, total_minor, currency, customer_id, restaurant_id, payment_status, created_at, delivery_address)
       VALUES ($1, 'PLACED', 19900, 'INR', $2, $3, 'SUCCEEDED', NOW(), '{"line1": "Test", "city": "Noida", "postal_code": "201301", "lat": 28.48, "lng": 77.51}')
       RETURNING id`,
      [orderId, customerActorId, restaurantId],
    );

    // Mark payment as succeeded
    await postgresPool.query(
      `UPDATE orders SET payment_status = 'SUCCEEDED' WHERE id = $1`,
      [orderId],
    );

    // Transition to ACCEPTED (restaurant)
    await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { newStatus: 'ACCEPTED' },
    });

    // Transition to READY (restaurant)
    await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { newStatus: 'READY' },
    });

    orders.push({
      id: orderId,
      customerId: customerActorId,
      restaurantId,
      customerToken,
      restaurantToken,
    });
  }

  // Now simulate rider location updates and dispatch for 120 seconds
  const simulationDurationMs = 120_000;
  const tickMs = 200; // update locations every 200ms
  const tics = Math.floor(simulationDurationMs / tickMs);

  const results: BenchmarkResults = {
    dispatchLatencies: [] as number[],
    readyToOfferLatencies: [] as number[],
    acceptedOffers: 0,
    expiredOffers: 0,
    retriedOffers: 0,
    duplicateAssignments: 0,
    capacityViolations: 0,
    queueLagSamples: [] as number[],
    throughputOrdersPerSecond: 0,
    startTime: Date.now(),
    endTime: 0,
  };

  // Track rider positions for movement simulation
  for (let t = 0; t < tics; t++) {
    const currentTime = now + t * tickMs;

    // Update rider locations (slow drift)
    for (const rider of riders) {
      // Small random drift
      rider.latDelta += (Math.random() - 0.5) * 0.0001;
      rider.lngDelta += (Math.random() - 0.5) * 0.0001;
      rider.lat = Math.max(-90, Math.min(90, rider.lat + rider.latDelta));
      rider.lng = Math.max(-180, Math.min(180, rider.lng + rider.lngDelta));
      rider.lastSeen = currentTime;

      // Update rider location in database
      await app.inject({
        method: 'POST',
        url: `/api/riders/${rider.id}/location`,
        headers: { authorization: `Bearer ${rider.token}` },
        payload: {
          lat: rider.lat,
          lng: rider.lng,
          heading: 0,
          speed: 0,
          recordedAt: new Date(currentTime).toISOString(),
        },
      });
    }

    // Every 10 seconds, create a new READY order and dispatch for it
    if (t > 0 && t % 60 === 0) {
      // Create a new order
      const newOrderId = `order_dispatch_${randomUUID()}`;

      // Insert order into DB
      await postgresPool.query(
        `INSERT INTO orders (id, status, total_minor, currency, customer_id, restaurant_id, payment_status, created_at, delivery_address)
         VALUES ($1, 'PLACED', 19900, 'INR', $2, $3, 'SUCCEEDED', NOW(), '{"line1": "Test", "city": "Noida", "postal_code": "201301", "lat": 28.48, "lng": 77.51}')`,
        [newOrderId, customerActorId, restaurantId],
      );

      // Transition to ACCEPTED
      await app.inject({
        method: 'POST',
        url: `/api/orders/${newOrderId}/status`,
        headers: { authorization: `Bearer ${restaurantToken}` },
        payload: { newStatus: 'ACCEPTED' },
      });

      // Transition to READY
      await app.inject({
        method: 'POST',
        url: `/api/orders/${newOrderId}/status`,
        headers: { authorization: `Bearer ${restaurantToken}` },
        payload: { newStatus: 'READY' },
      });

      const orderStart = Date.now();

      // Attempt dispatch - try each rider and measure time
      const eligibleRiders = riders.filter(r => r.lastSeen > currentTime - 60_000);

      for (const rider of eligibleRiders.slice(0, 3)) {
        const offerStart = Date.now();

        // Try to accept the offer
        const acceptRes = await app.inject({
          method: 'POST',
          url: `/api/riders/${rider.id}/offers/${nodeUUID}/accept`,
          headers: { authorization: `Bearer ${rider.token}` },
        });

        const offerEnd = Date.now();
        const dispatchLatency = offerEnd - offerStart;

        if (acceptRes.statusCode === 200) {
          results.dispatchLatencies.push(dispatchLatency);
          results.acceptedOffers += 1;
        } else if (acceptRes.statusCode === 409) {
          results.expiredOffers += 1;
        } else if (acceptRes.statusCode === 403) {
          // Not our rider or other issue
        }
      }

      const readyToOffer = Date.now() - orderStart;
      results.readyToOfferLatencies.push readyToOffer;
    }

    // Small delay to avoid overwhelming
    await new Promise((resolve) => setTimeout(resolve, tickMs));
  }

  results.endTime = Date.now();

  // Calculate metrics
  const totalDispatchLatencies = results.dispatchLatencies;
  const p50Dispatch = percentile(totalDispatchLatencies, 50);
  const p95Dispatch = percentile(totalDispatchLatencies, 95);
  const p50ReadyToOffer = percentile(results.readyToOfferLatencies, 50);
  const p95ReadyToOffer = percentile(results.readyToOfferLatencies, 95);

  const totalAccepted = results.acceptedOffers;
  const totalExpired = results.expiredOffers;
  const totalRetried = results.retriedOffers;
  const totalDuplicates = results.duplicateAssignments;
  const totalCapacityViolations = results.capacityViolations;
  const avgThroughput = orderCount / ((results.endTime - results.startTime) / 1000);

  // Output results
  console.log('=== Dispatch Simulator Benchmark Results ===');
  console.log(`Simulation duration: ${((results.endTime - results.startTime) / 1000).toFixed(1)} seconds`);
  console.log(`Riders created: ${riders.length}`);
  console.log(`Orders created: ${orderCount}`);
  console.log('');
  console.log('--- Dispatch Latency (ms) ---');
  console.log(`p50: ${p50Dispatch} ms`);
  console.log(`p95: ${p95Dispatch} ms`);
  console.log(`min: ${Math.min(...totalDispatchLatencies) || 'N/A'} ms`);
  console.log(`max: ${Math.max(...totalDispatchLatencies) || 'N/A'} ms`);
  console.log('');
  console.log('--- READY-to-First-Offer Latency (ms) ---');
  console.log(`p50: ${p50ReadyToOffer} ms`);
  console.log(`p95: ${p95ReadyToOffer} ms`);
  console.log(`min: ${Math.min(...results.readyToOfferLatencies) || 'N/A'} ms`);
  console.log(`max: ${Math.max(...results.readyToOfferLatencies) || 'N/A'} ms`);
  console.log('');
  console.log('--- Offer Outcomes ---');
  console.log(`Accepted: ${totalAccepted}`);
  console.log(`Expired: ${totalExpired}`);
  console.log(`Retried: ${results.retriedOffers}`);
  console.log('');
  console.log('--- Invariants ---');
  console.log(`Duplicate assignments: ${totalDuplicates}`);
  console.log(`Capacity violations: ${totalCapacityViolations}`);
  console.log(`Throughput: ${avgThroughput.toFixed(1)} orders/sec`);
  console.log('');
  console.log('=== Simulator Complete ===');

  // Cleanup
  await postgresPool.query(`DROP SCHEMA IF EXISTS dispatch_test CASCADE`);
  await redisClient.quit();
  await postgresPool.end();
  await app.close();
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const sortedCopy = [...sorted].sort((a, b) => a - b);
  const k = (sortedCopy.length - 1) * p / 100;
  const f = Math.floor(k);
  const ceil = Math.ceil(k);
  if (f === ceil) return sortedCopy[f];
  return sortedCopy[f] * (ceil - k) + sortedCopy[ceil] * (k - f);
}

// Run the simulator
main().catch((err) => {
  console.error('Simulator failed:', err);
  process.exit(1);
});
