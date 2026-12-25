import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { buildApp } from '../../src/app.js';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';
import { closeRedisClient, createRedisClient } from '../../src/plugins/redis.js';

describe('Infrastructure integration (PostgreSQL/PostGIS & Redis)', () => {
  let pool: Pool;
  let redis: Redis;
  let app: FastifyInstance;

  beforeAll(async () => {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    redis = createRedisClient(env);
    app = await buildApp({
      env,
      postgresPool: pool,
      redisClient: redis,
    });
  });

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      pool ? closePostgresPool(pool) : Promise.resolve(),
      redis ? closeRedisClient(redis) : Promise.resolve(),
    ]);
  });

  it('connects to PostgreSQL with PostGIS available', async () => {
    const result = await pool.query<{ version: string }>('SELECT PostGIS_Version() AS version');
    expect(result.rows[0]?.version).toBeTruthy();
  });

  it('connects to Redis and responds to PING', async () => {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const pong = await redis.ping();
    expect(pong).toBe('PONG');
  });

  it('serves /ready as 200 against real PostgreSQL and Redis', async () => {
    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      dependencies: { postgres: 'ok', redis: 'ok' },
    });
  });
});
