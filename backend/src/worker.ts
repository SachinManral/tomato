import type { Pool } from 'pg';
import type { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import pino from 'pino';
import { loadEnvFromProcess, type Env } from './config/env.js';
import { buildLoggerOptions } from './config/logger.js';
import { closePostgresPool, createPostgresPool } from './plugins/postgres.js';
import {
  createBullMqConnection,
  createDispatchQueue,
  createOfferExpiryQueue,
  type DispatchOrderJobData,
  type ExpireOfferJobData,
} from './events/queues.js';
import { OutboxPublisher, sanitizeJobIdPart } from './events/outbox-publisher.js';
import { DispatchRepository } from './modules/dispatch/dispatch.repository.js';
import { createDispatchWorker, type DispatchWorkerMetrics } from './workers/dispatch.worker.js';
import { createOfferExpiryWorker, type OfferExpiryMetrics } from './workers/offer-expiry.worker.js';
import { withTimeout } from './common/utils/timeout.js';

export interface WorkerRuntime {
  pool: Pool;
  queueConnection: Redis;
  dispatchWorkerConnection: Redis;
  expiryWorkerConnection: Redis;
  dispatchQueue: Queue<DispatchOrderJobData>;
  offerExpiryQueue: Queue<ExpireOfferJobData>;
  outboxPublisher: OutboxPublisher;
  dispatchWorker: Worker<DispatchOrderJobData>;
  offerExpiryWorker: Worker<ExpireOfferJobData>;
  getHealth: () => {
    ready: boolean;
    dispatchMetrics: DispatchWorkerMetrics;
    expiryMetrics: OfferExpiryMetrics;
  };
  shutdown: (signal: string) => Promise<void>;
}

export async function recoverPendingDispatchWork(options: {
  dispatchRepository: Pick<DispatchRepository, 'findRecoverableWork'>;
  dispatchQueue: Pick<Queue<DispatchOrderJobData>, 'add'>;
  offerExpiryQueue: Pick<Queue<ExpireOfferJobData>, 'add'>;
}): Promise<{ recoveredOrders: number; recoveredOffers: number }> {
  const work = await options.dispatchRepository.findRecoverableWork();

  for (const pending of work.pendingOffers) {
    await options.offerExpiryQueue.add(
      'expire-offer',
      {
        offerId: pending.offerId,
        orderId: pending.orderId,
        riderId: pending.riderId,
      },
      {
        delay: Math.max(0, pending.remainingDelayMs),
        jobId: `expire_${sanitizeJobIdPart(pending.offerId)}`,
      },
    );
  }

  for (const orderId of work.readyOrderIdsWithoutOffer) {
    await options.dispatchQueue.add(
      'dispatch-order',
      { orderId, source: 'outbox' },
      { jobId: `recover_${sanitizeJobIdPart(orderId)}_${Date.now()}` },
    );
  }

  return {
    recoveredOrders: work.readyOrderIdsWithoutOffer.length,
    recoveredOffers: work.pendingOffers.length,
  };
}

export async function startWorkerRuntime(envOverride?: Env): Promise<WorkerRuntime> {
  const env = envOverride ?? (await loadEnvFromProcess());
  const logger = pino(buildLoggerOptions(env));

  const pool = createPostgresPool(env, logger as never);
  const queueConnection = createBullMqConnection(env, logger);
  const dispatchWorkerConnection = createBullMqConnection(env, logger);
  const expiryWorkerConnection = createBullMqConnection(env, logger);

  const dispatchQueue = createDispatchQueue(queueConnection);
  const offerExpiryQueue = createOfferExpiryQueue(queueConnection);
  const dispatchRepository = new DispatchRepository(pool);

  const outboxPublisher = new OutboxPublisher({
    pool,
    dispatchQueue,
    logger,
    batchSize: env.OUTBOX_BATCH_SIZE,
    claimLeaseSeconds: env.OUTBOX_CLAIM_LEASE_SECONDS,
    pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
  });

  const { worker: dispatchWorker, metrics: dispatchMetrics } = createDispatchWorker({
    connection: dispatchWorkerConnection,
    dispatchRepository,
    dispatchQueue,
    offerExpiryQueue,
    logger,
    concurrency: env.DISPATCH_WORKER_CONCURRENCY,
    radiusMeters: env.DISPATCH_RADIUS_METERS,
    offlineAfterSeconds: env.RIDER_OFFLINE_AFTER_SECONDS,
    offerTtlSeconds: env.OFFER_TTL_SECONDS,
    maxRetryDelaySeconds: env.DISPATCH_MAX_RETRY_DELAY_SECONDS,
    maxAttempts: env.DISPATCH_MAX_ATTEMPTS,
  });

  const { worker: offerExpiryWorker, metrics: expiryMetrics } = createOfferExpiryWorker({
    connection: expiryWorkerConnection,
    dispatchRepository,
    dispatchQueue,
    logger,
    concurrency: env.EXPIRY_WORKER_CONCURRENCY,
  });

  const recovered = await recoverPendingDispatchWork({
    dispatchRepository,
    dispatchQueue,
    offerExpiryQueue,
  });
  logger.info(recovered, 'Recovered pending dispatch work on worker startup');

  outboxPublisher.start();

  let activeShutdown: Promise<void> | null = null;
  const shutdown = (signal: string): Promise<void> => {
    if (activeShutdown) {
      return activeShutdown;
    }
    activeShutdown = (async () => {
      logger.info({ signal }, 'Shutting down worker runtime');
      await withTimeout(
        (async () => {
          await outboxPublisher.stop();
          await Promise.allSettled([dispatchWorker.close(), offerExpiryWorker.close()]);
          await Promise.allSettled([dispatchQueue.close(), offerExpiryQueue.close()]);
          await Promise.allSettled([
            closePostgresPool(pool),
            queueConnection.quit().catch(() => queueConnection.disconnect()),
            dispatchWorkerConnection.quit().catch(() => dispatchWorkerConnection.disconnect()),
            expiryWorkerConnection.quit().catch(() => expiryWorkerConnection.disconnect()),
          ]);
        })(),
        env.SHUTDOWN_TIMEOUT_MS,
        'Worker shutdown timed out',
      ).catch((err) => {
        logger.error({ err }, 'Worker shutdown error');
      });
    })();
    return activeShutdown;
  };

  return {
    pool,
    queueConnection,
    dispatchWorkerConnection,
    expiryWorkerConnection,
    dispatchQueue,
    offerExpiryQueue,
    outboxPublisher,
    dispatchWorker,
    offerExpiryWorker,
    getHealth: () => ({
      ready: !dispatchWorker.closing && !offerExpiryWorker.closing,
      dispatchMetrics: { ...dispatchMetrics },
      expiryMetrics: { ...expiryMetrics },
    }),
    shutdown,
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('worker.ts') || process.argv[1].endsWith('worker.js'));

if (isMainModule) {
  try {
    const runtime = await startWorkerRuntime();
    const handleSignal = async (signal: string) => {
      await runtime.shutdown(signal);
      process.exit(0);
    };
    process.on('SIGINT', () => void handleSignal('SIGINT'));
    process.on('SIGTERM', () => void handleSignal('SIGTERM'));
  } catch (error) {
    console.error(
      'Failed to start worker runtime:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    process.exit(1);
  }
}
