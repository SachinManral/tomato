import { Worker, type Job, type Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import {
  DISPATCH_QUEUE_NAME,
  type DispatchOrderJobData,
  type ExpireOfferJobData,
} from '../events/queues.js';
import { sanitizeJobIdPart } from '../events/outbox-publisher.js';
import type {
  DispatchAttemptResult,
  DispatchRepository,
} from '../modules/dispatch/dispatch.repository.js';

export interface DispatchWorkerMetrics {
  attempts: number;
  offersCreated: number;
  reservationConflicts: number;
  noRiderRetries: number;
  exhaustedCount: number;
  ignoredCount: number;
  failedJobs: number;
}

export interface DispatchWorkerOptions {
  connection: Redis;
  dispatchRepository: Pick<DispatchRepository, 'attemptDispatchForOrder'>;
  dispatchQueue: Pick<Queue<DispatchOrderJobData>, 'add'>;
  offerExpiryQueue: Pick<Queue<ExpireOfferJobData>, 'add'>;
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  concurrency?: number;
  radiusMeters: number;
  offlineAfterSeconds: number;
  offerTtlSeconds: number;
  maxRetryDelaySeconds: number;
  maxAttempts: number;
}

export async function processDispatchJob(
  job: Pick<Job<DispatchOrderJobData>, 'id' | 'data'>,
  options: Omit<DispatchWorkerOptions, 'connection' | 'concurrency'>,
  metrics: DispatchWorkerMetrics,
): Promise<DispatchAttemptResult> {
  metrics.attempts += 1;

  const result = await options.dispatchRepository.attemptDispatchForOrder({
    orderId: job.data.orderId,
    radiusMeters: options.radiusMeters,
    offlineAfterSeconds: options.offlineAfterSeconds,
    offerTtlSeconds: options.offerTtlSeconds,
    maxRetryDelaySeconds: options.maxRetryDelaySeconds,
    maxAttempts: options.maxAttempts,
  });

  if (result.outcome === 'offered') {
    metrics.offersCreated += 1;
    metrics.reservationConflicts += result.reservationConflicts;

    await options.offerExpiryQueue.add(
      'expire-offer',
      {
        offerId: result.offer.offerId,
        orderId: result.offer.orderId,
        riderId: result.offer.riderId,
      },
      {
        delay: options.offerTtlSeconds * 1000,
        jobId: `expire_${sanitizeJobIdPart(result.offer.offerId)}`,
      },
    );

    options.logger?.info(
      {
        job_id: job.id,
        order_id: result.offer.orderId,
        offer_id: result.offer.offerId,
        rider_id: result.offer.riderId,
        candidate_count: result.candidateCount,
        reservation_conflicts: result.reservationConflicts,
        ready_to_offer_latency_ms: result.readyToOfferLatencyMs,
        cycle_number: result.offer.cycleNumber,
      },
      'Dispatch offer created and expiry scheduled',
    );
  } else if (result.outcome === 'retry_scheduled') {
    metrics.noRiderRetries += 1;
    metrics.reservationConflicts += result.reservationConflicts;

    await options.dispatchQueue.add(
      'dispatch-order',
      {
        orderId: job.data.orderId,
        source: 'retry_backoff',
        cycleNumber: result.cycleNumber,
      },
      {
        delay: result.delaySeconds * 1000,
        jobId: `dispatch_${sanitizeJobIdPart(job.data.orderId)}_cycle_${result.cycleNumber}`,
      },
    );

    options.logger?.info(
      {
        job_id: job.id,
        order_id: job.data.orderId,
        delay_seconds: result.delaySeconds,
        attempt_count: result.attemptCount,
        cycle_number: result.cycleNumber,
        candidate_count: result.candidateCount,
        reservation_conflicts: result.reservationConflicts,
      },
      'No eligible rider available; scheduled bounded dispatch retry',
    );
  } else if (result.outcome === 'exhausted') {
    metrics.exhaustedCount += 1;
    metrics.reservationConflicts += result.reservationConflicts;
    options.logger?.warn(
      {
        job_id: job.id,
        order_id: job.data.orderId,
        attempt_count: result.attemptCount,
      },
      'Dispatch exhausted maximum attempts without assigning a rider',
    );
  } else {
    metrics.ignoredCount += 1;
    options.logger?.debug(
      {
        job_id: job.id,
        order_id: job.data.orderId,
        reason: result.reason,
      },
      'Dispatch job ignored',
    );
  }

  return result;
}

export function createDispatchWorker(options: DispatchWorkerOptions): {
  worker: Worker<DispatchOrderJobData>;
  metrics: DispatchWorkerMetrics;
} {
  const metrics: DispatchWorkerMetrics = {
    attempts: 0,
    offersCreated: 0,
    reservationConflicts: 0,
    noRiderRetries: 0,
    exhaustedCount: 0,
    ignoredCount: 0,
    failedJobs: 0,
  };

  const worker = new Worker<DispatchOrderJobData>(
    DISPATCH_QUEUE_NAME,
    async (job) => processDispatchJob(job, options, metrics),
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
        order_id: job?.data?.orderId,
        err: { name: err.name, message: err.message },
      },
      'Dispatch worker job failed',
    );
  });

  return { worker, metrics };
}
