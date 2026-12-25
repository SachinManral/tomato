import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseEnv, loadEnvFromProcess } from '../../src/config/env.js';
import { requireAuthenticated } from '../../src/modules/auth/authentication.js';
import { provisionEvaluatorActors } from '../../src/modules/eval/eval.service.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';
import { closeRedisClient, createRedisClient } from '../../src/plugins/redis.js';

describe('authentication and evaluator actor integration', () => {
  let env: Awaited<ReturnType<typeof loadEnvFromProcess>>;
  let pool: Pool;
  let redis: Redis;
  let app: FastifyInstance;
  let ipBase = 10;
  let requestIpOffset = 0;
  const createdActorIds = new Set<string>();

  beforeAll(async () => {
    const configuredEnv = await loadEnvFromProcess();
    env = parseEnv({
      ...configuredEnv,
      EVAL_ENABLED: 'true',
      EVAL_ALLOWED_IPS: '127.0.0.1,::1',
    } as unknown as Record<string, string | undefined>);
    pool = createPostgresPool(env);
    redis = createRedisClient(env);
  }, 30000);

  beforeEach(async () => {
    ipBase += 30;
    requestIpOffset = 0;
    app = await makeApp({
      ...env,
      EVAL_ALLOWED_IPS: Array.from({ length: 20 }, (_, index) => `127.0.0.${ipBase + index}`).join(
        ',',
      ),
    });
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(async () => {
    if (createdActorIds.size > 0) {
      const ids = [...createdActorIds];
      await pool.query('DELETE FROM riders WHERE actor_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM restaurants WHERE actor_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [ids]);
    }
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
      redis ? closeRedisClient(redis) : Promise.resolve(),
    ]);
  });

  async function makeApp(appEnv: typeof env): Promise<FastifyInstance> {
    const instance = await buildApp({
      env: appEnv,
      postgresPool: pool,
      redisClient: redis,
      rateLimitRedis: redis,
    });
    instance.get(
      '/__test/authenticated-actor',
      { preHandler: requireAuthenticated(pool) },
      async (request) => ({
        id: request.actor?.id,
        role: request.actor?.role,
        token_id: request.actor?.tokenId,
      }),
    );
    return instance;
  }

  function nextRequestIp(): string {
    const ip = `127.0.0.${ipBase + requestIpOffset}`;
    requestIpOffset += 1;
    return ip;
  }

  async function provision(payload: object, remoteAddress = nextRequestIp()) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload,
      remoteAddress,
    });
    if (response.statusCode === 201) {
      const body = response.json() as {
        riders: Array<{ id: string; token: string; capacity: number }>;
        restaurants: Array<{ id: string; token: string }>;
        customers: Array<{ id: string; token: string }>;
      };
      for (const actor of [...body.riders, ...body.restaurants, ...body.customers]) {
        createdActorIds.add(actor.id);
      }
    }
    return response;
  }

  const minimalRequest = {
    riders: 0,
    restaurants: 0,
    customers: 0,
    near: { lat: 28.47, lng: 77.5 },
    rider_capacity: 2,
  };

  it('returns 404 when evaluator provisioning is disabled', async () => {
    const disabledApp = await buildApp({ env: { ...env, EVAL_ENABLED: false }, logger: false });
    try {
      const response = await disabledApp.inject({
        method: 'POST',
        url: '/api/eval/actors',
        payload: minimalRequest,
      });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    } finally {
      await disabledApp.close();
    }
  });

  it('provisions exact actor shapes, profiles, locations, capacities, and authenticating tokens', async () => {
    const response = await provision({
      riders: 2,
      restaurants: 1,
      customers: 2,
      near: { lat: 28.47, lng: 77.5 },
      rider_capacity: 3,
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(Object.keys(body).sort()).toEqual(['customers', 'restaurants', 'riders']);
    expect(body.riders).toHaveLength(2);
    expect(body.restaurants).toHaveLength(1);
    expect(body.customers).toHaveLength(2);
    for (const rider of body.riders) {
      expect(Object.keys(rider).sort()).toEqual(['capacity', 'id', 'token']);
      expect(rider.capacity).toBe(3);
      const stored = await pool.query<{
        actor_type: string;
        capacity: number;
        lat: number;
        lng: number;
      }>(
        `SELECT a.actor_type, r.capacity, ST_Y(r.location::geometry) AS lat,
                ST_X(r.location::geometry) AS lng
         FROM actors a JOIN riders r ON r.actor_id = a.id WHERE a.id = $1`,
        [rider.id],
      );
      expect(stored.rows[0]).toMatchObject({
        actor_type: 'rider',
        capacity: 3,
        lat: 28.47,
        lng: 77.5,
      });
      const authenticated = await app.inject({
        method: 'GET',
        url: '/__test/authenticated-actor',
        headers: { authorization: `Bearer ${rider.token}` },
      });
      expect(authenticated.statusCode).toBe(200);
      expect(authenticated.json()).toMatchObject({ id: rider.id, role: 'rider' });
    }
    for (const restaurant of body.restaurants) {
      expect(Object.keys(restaurant).sort()).toEqual(['id', 'token']);
      const stored = await pool.query<{
        actor_type: string;
        lat: number;
        lng: number;
        name: string;
      }>(
        `SELECT a.actor_type, r.lat, r.lng, r.name
         FROM actors a JOIN restaurants r ON r.actor_id = a.id WHERE a.id = $1`,
        [restaurant.id],
      );
      expect(stored.rows[0]).toMatchObject({ actor_type: 'restaurant', lat: 28.47, lng: 77.5 });
      expect(stored.rows[0]?.name).toMatch(/^Evaluator Test Restaurant/);
      const authenticated = await app.inject({
        method: 'GET',
        url: '/__test/authenticated-actor',
        headers: { authorization: `Bearer ${restaurant.token}` },
      });
      expect(authenticated.statusCode).toBe(200);
      expect(authenticated.json()).toMatchObject({ id: restaurant.id, role: 'restaurant' });
    }
    for (const customer of body.customers) {
      expect(Object.keys(customer).sort()).toEqual(['id', 'token']);
      const stored = await pool.query<{ actor_type: string }>(
        'SELECT actor_type FROM actors WHERE id = $1',
        [customer.id],
      );
      expect(stored.rows[0]?.actor_type).toBe('customer');
      const authenticated = await app.inject({
        method: 'GET',
        url: '/__test/authenticated-actor',
        headers: { authorization: `Bearer ${customer.token}` },
      });
      expect(authenticated.statusCode).toBe(200);
      expect(authenticated.json()).toMatchObject({ id: customer.id, role: 'customer' });
    }
  });

  it('accepts zero counts and rejects unknown keys, invalid coordinates, excessive counts, capacity and total', async () => {
    expect((await provision(minimalRequest)).statusCode).toBe(201);
    const badRequests = [
      { ...minimalRequest, extra: true },
      { ...minimalRequest, riders: -1 },
      { ...minimalRequest, riders: 1.5 },
      { ...minimalRequest, riders: 151 },
      { ...minimalRequest, customers: 501 },
      { ...minimalRequest, restaurants: 51 },
      { ...minimalRequest, rider_capacity: 0 },
      { ...minimalRequest, rider_capacity: 21 },
      { ...minimalRequest, near: { lat: 90.1, lng: 0 } },
      { ...minimalRequest, near: { lat: 0, lng: -180.1 } },
      { ...minimalRequest, riders: 150, restaurants: 50, customers: 401 },
      { ...minimalRequest, near: { lat: 1, lng: 2, extra: 3 } },
    ];
    for (const payload of badRequests) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/eval/actors',
        payload,
        remoteAddress: nextRequestIp(),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    }

    const oversized = await app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      headers: { 'content-type': 'application/json' },
      remoteAddress: nextRequestIp(),
      payload: `{"riders":0,"restaurants":0,"customers":0,"near":{"lat":0,"lng":0},"rider_capacity":2,"padding":"${'x'.repeat(9000)}"}`,
    });
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json().error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('enforces the configured IP allowlist and route-specific Redis rate limit', async () => {
    const deniedApp = await buildApp({
      env: { ...env, EVAL_ALLOWED_IPS: '192.0.2.4' },
      postgresPool: pool,
      redisClient: redis,
      rateLimitRedis: redis,
      logger: false,
    });
    try {
      const denied = await deniedApp.inject({
        method: 'POST',
        url: '/api/eval/actors',
        payload: minimalRequest,
        remoteAddress: `127.0.0.${ipBase}`,
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error.code).toBe('EVALUATOR_IP_FORBIDDEN');
    } finally {
      await deniedApp.close();
    }

    const rateApp = await buildApp({
      env: { ...env, EVAL_ALLOWED_IPS: `127.0.0.${ipBase + 19}` },
      postgresPool: pool,
      redisClient: redis,
      rateLimitRedis: redis,
      logger: false,
    });
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await rateApp.inject({
          method: 'POST',
          url: '/api/eval/actors',
          payload: minimalRequest,
          remoteAddress: `127.0.0.${ipBase + 19}`,
        });
        expect(response.statusCode).toBe(201);
      }
      const limited = await rateApp.inject({
        method: 'POST',
        url: '/api/eval/actors',
        payload: minimalRequest,
        remoteAddress: `127.0.0.${ipBase + 19}`,
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('RATE_LIMITED');
    } finally {
      await rateApp.close();
    }
  });

  it('rolls back actor and profile inserts after a database failure', async () => {
    const capturedActorIds: string[] = [];
    const failedPool = {
      connect: async () => {
        const client = await pool.connect();
        const wrapped = {
          query: async (sql: string, values?: unknown[]) => {
            if (sql.startsWith('INSERT INTO actors')) {
              capturedActorIds.push(String(values?.[0]));
            }
            if (sql.startsWith('INSERT INTO riders')) {
              throw new Error('Injected profile insert failure');
            }
            return client.query(sql, values);
          },
          release: () => client.release(),
        };
        return wrapped as unknown as PoolClient;
      },
    };

    await expect(
      provisionEvaluatorActors(app, env, failedPool, {
        ...minimalRequest,
        riders: 1,
      }),
    ).rejects.toThrow('Injected profile insert failure');
    expect(capturedActorIds).toHaveLength(1);
    const result = await pool.query('SELECT id FROM actors WHERE id = $1', [capturedActorIds[0]]);
    expect(result.rows).toHaveLength(0);
  });

  it('creates independent actor IDs and tokens on repeated requests', async () => {
    const first = await provision({ ...minimalRequest, customers: 1 });
    const second = await provision({ ...minimalRequest, customers: 1 });
    const firstActor = first.json().customers[0];
    const secondActor = second.json().customers[0];
    expect(firstActor.id).not.toBe(secondActor.id);
    expect(firstActor.token).not.toBe(secondActor.token);
  });
});
