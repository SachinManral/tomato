import { Redis } from 'ioredis';
import type { FastifyBaseLogger } from 'fastify';
import type { Env } from '../config/env.js';
import { withTimeout } from '../common/utils/timeout.js';
import type { DependencyCheckResult } from './postgres.js';

export function createRedisClient(
  env: Pick<Env, 'REDIS_URL' | 'REDIS_CONNECT_TIMEOUT_MS' | 'REDIS_COMMAND_TIMEOUT_MS'>,
  logger?: FastifyBaseLogger,
): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: env.REDIS_COMMAND_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    enableReadyCheck: true,
  });

  client.on('error', (err) => {
    if (logger) {
      logger.error({ err: { name: err.name, message: err.message } }, 'Redis client error');
    }
  });

  return client;
}

export async function checkRedisReadiness(
  client: Pick<Redis, 'status' | 'connect' | 'ping'>,
  timeoutMs: number,
): Promise<DependencyCheckResult> {
  try {
    const check = async () => {
      if (client.status === 'wait') {
        await client.connect();
      }
      const response = await client.ping();
      if (response !== 'PONG') {
        throw new Error('Unexpected Redis PING response');
      }
    };
    await withTimeout(check(), timeoutMs, 'Redis readiness check timed out');
    return { ok: true };
  } catch {
    return { ok: false, error: 'Redis unavailable' };
  }
}

export async function closeRedisClient(
  client: Pick<Redis, 'status' | 'quit' | 'disconnect'>,
): Promise<void> {
  if (client.status === 'end') {
    return;
  }
  try {
    await withTimeout(client.quit(), 2000, 'Redis quit timed out');
  } catch {
    client.disconnect();
  }
}
