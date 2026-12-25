import { Worker, type Job, type Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import {
  OFFER_EXPIRY_QUEUE_NAME,
  type DispatchOrderJobData,
  type ExpireOfferJobData,
} from '../events/queues.js';
import { sanitizeJobIdPart } from '../events/outbox-publisher.js';
import type {
  DispatchRepository,
  ExpireOfferResult,
} from '../modules/dispatch/dispatch.repository.js';

export interface OfferExpiryMetrics {
  processed: number;
  expired: number;
  skipped: number;
  failedJobs: number;
}

export interface OfferExpiryWorkerOptions {
  connection: Redis;
  dispatchRepository: Pick<DispatchRepository, 'expireOfferIfPending'>;
  dispatchQueue: Pick<Queue<DispatchOrderJobData>, 'add'>;
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  concurrency?: number;
}

export async function processOfferExpiryJob(
  job: Pick<Job<ExpireOfferJobData>, 'id' | 'data'>,
  options: Omit<OfferExpiryWorkerOptions, 'connection' | 'concurrency'>,
  metrics: OfferExpiryMetrics,
): Promise<ExpireOfferResult> {
  metrics.processed += 1;

  const result = await options.dispatchRepository.expireOfferIfPending(job.data.offerId);

  if (result.expired) {
    metrics.expired += 1;
    options.logger?.info(
      {
        job_id: job.id,
        offer_id: job.data.offerId,
        order_id: result.orderId,
        rider_id: result.riderId,
        order_still_ready: result.orderStillReady,
      },
      'Expired pending rider offer and released reservation',
    );

    if (result.orderStillReady && result.orderId) {
      await options.dispatchQueue.add(
        'dispatch-order',
        {
          orderId: result.orderId,
          source: 'expiry_progression',
        },
        {
          jobId: `dispatch_${sanitizeJobIdPart(result.orderId)}_after_${sanitizeJobIdPart(job.data.offerId)}`,
        },
      );
    }
  } else {
    metrics.skipped += 1;
    options.logger?.debug(
      {
        job_id: job.id,
        offer_id: job.data.offerId,
        reason: result.reason,
      },
      'Offer expiry skipped',
    );
  }

  return result;
}

export function createOfferExpiryWorker(options: OfferExpiryWorkerOptions): {
  worker: Worker<ExpireOfferJobData>;
  metrics: OfferExpiryMetrics;
} {
  const metrics: OfferExpiryMetrics = {
    processed: 0,
    expired: 0,
    skipped: 0,
    failedJobs: 0,
  };

  const worker = new Worker<ExpireOfferJobData>(
    OFFER_EXPIRY_QUEUE_NAME,
    async (job) => processOfferExpiryJob(job, options, metrics),
    {
      connection: options.connection,
      concurrency: options.concurrency ?? 10,
    },
  );

  worker.on('failed', (job, err) => {
    metrics.failedJobs += 1;
    options.logger?.error(
      {
        job_id: job?.id,
        offer_id: job?.data?.offerId,
        order_id: job?.data?.orderId,
        err: { name: err.name, message: err.message },
      },
      'Offer expiry worker job failed',
    );
  });

  return { worker, metrics };
}
