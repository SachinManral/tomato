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
      resources.app?.log.info({ signal }, 'Shutting down gracefully');

      try {
        await withTimeout(
          (async () => {
            if (resources.app) {
              await resources.app.close();
            }

            const results = await Promise.allSettled([
              resources.postgresPool
                ? closePostgresPool(resources.postgresPool)
                : Promise.resolve(),
              resources.redisClient ? closeRedisClient(resources.redisClient) : Promise.resolve(),
            ]);

            const failed = results.find((r) => r.status === 'rejected');
            if (failed && failed.status === 'rejected') {
              throw failed.reason;
            }
          })(),
          resources.shutdownTimeoutMs,
          'Graceful shutdown timed out',
        );
      } catch (err) {
        exitCode = 1;
        resources.app?.log.error({ err }, 'Error during graceful shutdown');
      }

      resources.onExit?.(exitCode);
    })();

    return activeShutdown;
  };
}

export async function cleanupPartialStartup(resources: {
  app?: Pick<FastifyInstance, 'close'>;
  postgresPool?: Pick<Pool, 'end'>;
  redisClient?: Pick<Redis, 'status' | 'quit' | 'disconnect'>;
}): Promise<void> {
  await Promise.allSettled([
    resources.app ? resources.app.close() : Promise.resolve(),
    resources.postgresPool ? closePostgresPool(resources.postgresPool) : Promise.resolve(),
    resources.redisClient ? closeRedisClient(resources.redisClient) : Promise.resolve(),
  ]);
}
