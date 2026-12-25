import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { closePostgresPool } from '../../plugins/postgres.js';
import { closeRedisClient } from '../../plugins/redis.js';
import { withTimeout } from './timeout.js';

export interface ShutdownResources {
  app?: Pick<FastifyInstance, 'close' | 'log'>;
  postgresPool?: Pick<Pool, 'end'>;
  redisClient?: Pick<Redis, 'status' | 'quit' | 'disconnect'>;
  shutdownTimeoutMs: number;
  onExit?: (code: number) => void;
}

export function createShutdownHandler(resources: ShutdownResources) {
  let activeShutdown: Promise<void> | null = null;

  return (signal: string): Promise<void> => {
    if (activeShutdown) {
      return activeShutdown;
    }

    activeShutdown = (async () => {
      let exitCode = 0;
      const log = resources.app?.log;
      log?.info({ signal }, 'Shutting down gracefully');

      const perStageTimeoutMs = Math.max(250, Math.floor(resources.shutdownTimeoutMs / 2));

      if (resources.app) {
        try {
          await withTimeout(
            resources.app.close(),
            perStageTimeoutMs,
            'Fastify server close timed out',
            (lateErr) => log?.warn({ err: lateErr }, 'Fastify close failed after timeout'),
          );
        } catch (err) {
          exitCode = 1;
          log?.error({ err }, 'Error closing Fastify server during shutdown');
        }
      }

      const cleanupTasks: Array<Promise<{ name: string }>> = [];

      if (resources.postgresPool) {
        cleanupTasks.push(
          withTimeout(
            closePostgresPool(resources.postgresPool),
            perStageTimeoutMs,
            'PostgreSQL pool close timed out',
            (lateErr) => log?.warn({ err: lateErr }, 'PostgreSQL pool close failed after timeout'),
          ).then(() => ({ name: 'postgres' })),
        );
      }

      if (resources.redisClient) {
        cleanupTasks.push(
          withTimeout(
            closeRedisClient(resources.redisClient),
            perStageTimeoutMs,
            'Redis client close timed out',
            (lateErr) => log?.warn({ err: lateErr }, 'Redis client close failed after timeout'),
          ).then(() => ({ name: 'redis' })),
        );
      }

      const results = await Promise.allSettled(cleanupTasks);
      for (const result of results) {
        if (result.status === 'rejected') {
          exitCode = 1;
          log?.error({ err: result.reason }, 'Error closing dependency during shutdown');
        }
      }

      resources.onExit?.(exitCode);
    })();

    return activeShutdown;
  };
}

export async function cleanupPartialStartup(
  resources: {
    app?: Pick<FastifyInstance, 'close'>;
    postgresPool?: Pick<Pool, 'end'>;
    redisClient?: Pick<Redis, 'status' | 'quit' | 'disconnect'>;
  },
  timeoutMs = 5000,
): Promise<void> {
  await Promise.allSettled([
    resources.app
      ? withTimeout(resources.app.close(), timeoutMs, 'Partial startup app close timed out')
      : Promise.resolve(),
    resources.postgresPool
      ? withTimeout(
          closePostgresPool(resources.postgresPool),
          timeoutMs,
          'Partial startup PostgreSQL close timed out',
        )
      : Promise.resolve(),
    resources.redisClient
      ? withTimeout(
          closeRedisClient(resources.redisClient),
          timeoutMs,
          'Partial startup Redis close timed out',
        )
      : Promise.resolve(),
  ]);
}
