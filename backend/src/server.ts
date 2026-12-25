import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { loadEnvFromProcess, type Env } from './config/env.js';
import { createPostgresPool } from './plugins/postgres.js';
import { createRedisClient } from './plugins/redis.js';
import { cleanupPartialStartup, createShutdownHandler } from './common/utils/lifecycle.js';

export interface StartServerDependencies {
  env?: Env;
  createPool?: (env: Env) => Pick<Pool, 'query' | 'end'> & Partial<Pick<Pool, 'connect'>>;
  createRedis?: (env: Env) => Pick<Redis, 'status' | 'connect' | 'ping' | 'quit' | 'disconnect'>;
  listen?: (app: FastifyInstance, host: string, port: number) => Promise<void>;
}

export async function startServer(deps: StartServerDependencies = {}): Promise<{
  app: FastifyInstance;
  postgresPool: Pick<Pool, 'query' | 'end'> & Partial<Pick<Pool, 'connect'>>;
  redisClient: Pick<Redis, 'status' | 'connect' | 'ping' | 'quit' | 'disconnect'>;
  shutdown: (signal: string) => Promise<void>;
}> {
  const env = deps.env ?? (await loadEnvFromProcess());

  let postgresPool: (Pick<Pool, 'query' | 'end'> & Partial<Pick<Pool, 'connect'>>) | undefined;
  let redisClient: Pick<Redis, 'status' | 'connect' | 'ping' | 'quit' | 'disconnect'> | undefined;
  let app: FastifyInstance | undefined;

  try {
    postgresPool = (deps.createPool ?? ((e) => createPostgresPool(e)))(env);
    redisClient = (deps.createRedis ?? ((e) => createRedisClient(e)))(env);

    app = await buildApp({
      env,
      postgresPool,
      redisClient,
      ...(!deps.createRedis ? { rateLimitRedis: redisClient as Redis } : {}),
    });

    if (deps.listen) {
      await deps.listen(app, env.HOST, env.PORT);
    } else {
      await app.listen({ host: env.HOST, port: env.PORT });
    }

    const shutdown = createShutdownHandler({
      app,
      postgresPool,
      redisClient,
      shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
      onExit: (code) => process.exit(code),
    });

    return { app, postgresPool, redisClient, shutdown };
  } catch (error) {
    await cleanupPartialStartup({
      ...(app ? { app } : {}),
      ...(postgresPool ? { postgresPool } : {}),
      ...(redisClient ? { redisClient } : {}),
    });
    throw error;
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isMainModule) {
  try {
    const { shutdown } = await startServer();
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (error) {
    console.error(
      'Failed to start server:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    process.exit(1);
  }
}
