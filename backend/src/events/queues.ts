import { Queue, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
import type { FastifyBaseLogger } from 'fastify';
import type { Env } from '../config/env.js';

export const DISPATCH_QUEUE_NAME = 'tomato-dispatch';
export const OFFER_EXPIRY_QUEUE_NAME = 'tomato-offer-expiry';

export interface DispatchOrderJobData {
  orderId: string;
  source: 'outbox' | 'expiry_progression' | 'retry_backoff';
  outboxId?: string;
  cycleNumber?: number;
}

export interface ExpireOfferJobData {
  offerId: string;
  orderId: string;
  riderId: string;
}

export function createBullMqConnection(
  env: Pick<Env, 'REDIS_URL' | 'REDIS_CONNECT_TIMEOUT_MS'>,
  logger?: Pick<FastifyBaseLogger, 'error'>,
): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
  });

  client.on('error', (err) => {
    logger?.error({ err: { name: err.name, message: err.message } }, 'BullMQ Redis error');
  });

  return client;
}

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 1000,
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

export function createDispatchQueue(connection: Redis): Queue<DispatchOrderJobData> {
  return new Queue<DispatchOrderJobData>(DISPATCH_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

export function createOfferExpiryQueue(connection: Redis): Queue<ExpireOfferJobData> {
  return new Queue<ExpireOfferJobData>(OFFER_EXPIRY_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}
