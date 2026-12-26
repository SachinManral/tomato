import { describe, expect, it, vi } from 'vitest';
import { OutboxPublisher, sanitizeJobIdPart } from '../../src/events/outbox-publisher.js';
import {
  processDispatchJob,
  type DispatchWorkerMetrics,
} from '../../src/workers/dispatch.worker.js';
import {
  processOfferExpiryJob,
  type OfferExpiryMetrics,
} from '../../src/workers/offer-expiry.worker.js';

describe('OutboxPublisher unit', () => {
  it('sanitizes BullMQ job IDs safely', () => {
    expect(sanitizeJobIdPart('abc-123_XYZ')).toBe('abc-123_XYZ');
    expect(sanitizeJobIdPart('order:123/v1')).toBe('order_123_v1');
  });

  it('publishes READY transition outbox events to dispatch queue and marks published', async () => {
    const outboxId = '11111111-1111-4111-8111-111111111111';
    const orderId = '22222222-2222-4222-8222-222222222222';
    const queries: string[] = [];

    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('SELECT id')) {
          return { rows: [{ id: outboxId }] };
        }
        if (sql.includes('UPDATE outbox')) {
          return {
            rows: [
              {
                id: outboxId,
                order_id: orderId,
                event_type: 'order.status.transition',
                aggregate_type: 'order',
                aggregate_id: orderId,
                payload: { order_id: orderId, new_status: 'READY', version: 3 },
                created_at: new Date(),
                publish_attempts: 1,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn(async (sql: string) => {
        if (sql.includes('COUNT(*)')) {
          return { rows: [{ pending_count: '0', oldest_age_ms: null }] };
        }
        return { rows: [] };
      }),
    };

    const dispatchQueue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }) };
    const publisher = new OutboxPublisher({
      pool: pool as never,
      dispatchQueue: dispatchQueue as never,
    });

    const stats = await publisher.pollOnce();
    expect(stats.claimedCount).toBe(1);
    expect(stats.publishedCount).toBe(1);
    expect(stats.failedCount).toBe(0);
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'dispatch-order',
      { orderId, source: 'outbox', outboxId },
      { jobId: `dispatch_${orderId}_v3` },
    );
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('SET published_at = NOW()'), [
      outboxId,
    ]);
  });

  it('records backoff and leaves published_at NULL when Redis queue add fails', async () => {
    const outboxId = '11111111-1111-4111-8111-111111111111';
    const orderId = '22222222-2222-4222-8222-222222222222';

    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT id')) return { rows: [{ id: outboxId }] };
        if (sql.includes('UPDATE outbox')) {
          return {
            rows: [
              {
                id: outboxId,
                order_id: orderId,
                event_type: 'order.status.transition',
                aggregate_type: 'order',
                aggregate_id: orderId,
                payload: { order_id: orderId, new_status: 'READY', version: 3 },
                created_at: new Date(),
                publish_attempts: 2,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn(async (sql: string) => {
        if (sql.includes('COUNT(*)')) {
          return { rows: [{ pending_count: '1', oldest_age_ms: '120' }] };
        }
        return { rows: [] };
      }),
    };

    const dispatchQueue = { add: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    const publisher = new OutboxPublisher({
      pool: pool as never,
      dispatchQueue: dispatchQueue as never,
    });

    const stats = await publisher.pollOnce();
    expect(stats.claimedCount).toBe(1);
    expect(stats.publishedCount).toBe(0);
    expect(stats.failedCount).toBe(1);
    expect(stats.pendingBacklogCount).toBe(1);
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('SET locked_until = NOW()'), [
      outboxId,
      4,
      'ECONNREFUSED',
    ]);
  });

  it('routes order.offer.expired with order_still_ready=true to dispatchQueue with deterministic jobId', async () => {
    const outboxId = '11111111-1111-4111-8111-111111111112';
    const orderId = '22222222-2222-4222-8222-222222222223';
    const offerId = '33333333-3333-4333-8333-333333333333';

    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT id')) return { rows: [{ id: outboxId }] };
        if (sql.includes('UPDATE outbox')) {
          return {
            rows: [
              {
                id: outboxId,
                order_id: orderId,
                event_type: 'order.offer.expired',
                aggregate_type: 'order',
                aggregate_id: orderId,
                payload: {
                  order_id: orderId,
                  offer_id: offerId,
                  rider_id: '44444444-4444-4444-8444-444444444444',
                  order_still_ready: true,
                },
                created_at: new Date(),
                publish_attempts: 1,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn(async (sql: string) => {
        if (sql.includes('COUNT(*)')) {
          return { rows: [{ pending_count: '0', oldest_age_ms: null }] };
        }
        return { rows: [] };
      }),
    };

    const dispatchQueue = { add: vi.fn().mockResolvedValue({ id: 'job-exp-prog' }) };
    const publisher = new OutboxPublisher({
      pool: pool as never,
      dispatchQueue: dispatchQueue as never,
    });

    const stats = await publisher.pollOnce();
    expect(stats.publishedCount).toBe(1);
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'dispatch-order',
      { orderId, source: 'expiry_progression', outboxId },
      { jobId: `dispatch_${orderId}_after_${offerId}` },
    );
  });
});

describe('Dispatch and OfferExpiry worker handlers', () => {
  it('schedules delayed offer expiry when an offer is created', async () => {
    const metrics: DispatchWorkerMetrics = {
      attempts: 0,
      offersCreated: 0,
      reservationConflicts: 0,
      noRiderRetries: 0,
      exhaustedCount: 0,
      ignoredCount: 0,
      failedJobs: 0,
    };
    const offerExpiryQueue = { add: vi.fn().mockResolvedValue({ id: 'exp-1' }) };
    const dispatchQueue = { add: vi.fn() };
    const dispatchRepository = {
      attemptDispatchForOrder: vi.fn().mockResolvedValue({
        outcome: 'offered',
        offer: {
          offerId: 'offer-1',
          orderId: 'order-1',
          riderId: 'rider-1',
          expiresAt: new Date(Date.now() + 30_000),
          cycleNumber: 1,
        },
        candidateCount: 2,
        reservationConflicts: 1,
        readyToOfferLatencyMs: 25,
      }),
    };

    await processDispatchJob(
      { id: 'job-1', data: { orderId: 'order-1', source: 'outbox' } },
      {
        dispatchRepository: dispatchRepository as never,
        dispatchQueue: dispatchQueue as never,
        offerExpiryQueue: offerExpiryQueue as never,
        radiusMeters: 5000,
        offlineAfterSeconds: 60,
        offerTtlSeconds: 30,
        maxRetryDelaySeconds: 60,
        maxAttempts: 20,
      },
      metrics,
    );

    expect(metrics.offersCreated).toBe(1);
    expect(metrics.reservationConflicts).toBe(1);
    expect(offerExpiryQueue.add).toHaveBeenCalledWith(
      'expire-offer',
      { offerId: 'offer-1', orderId: 'order-1', riderId: 'rider-1' },
      { delay: 30_000, jobId: 'expire_offer-1' },
    );
  });

  it('schedules bounded retry when no rider is available', async () => {
    const metrics: DispatchWorkerMetrics = {
      attempts: 0,
      offersCreated: 0,
      reservationConflicts: 0,
      noRiderRetries: 0,
      exhaustedCount: 0,
      ignoredCount: 0,
      failedJobs: 0,
    };
    const dispatchQueue = { add: vi.fn().mockResolvedValue({ id: 'retry-1' }) };
    const dispatchRepository = {
      attemptDispatchForOrder: vi.fn().mockResolvedValue({
        outcome: 'retry_scheduled',
        delaySeconds: 8,
        attemptCount: 3,
        cycleNumber: 2,
        candidateCount: 0,
        reservationConflicts: 0,
      }),
    };

    await processDispatchJob(
      { id: 'job-2', data: { orderId: 'order-1', source: 'outbox' } },
      {
        dispatchRepository: dispatchRepository as never,
        dispatchQueue: dispatchQueue as never,
        offerExpiryQueue: { add: vi.fn() } as never,
        radiusMeters: 5000,
        offlineAfterSeconds: 60,
        offerTtlSeconds: 30,
        maxRetryDelaySeconds: 60,
        maxAttempts: 20,
      },
      metrics,
    );

    expect(metrics.noRiderRetries).toBe(1);
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'dispatch-order',
      { orderId: 'order-1', source: 'retry_backoff', cycleNumber: 2 },
      { delay: 8000, jobId: 'dispatch_order-1_cycle_2' },
    );
  });

  it('enqueues next dispatch progression when an expired offer is released on a READY order', async () => {
    const metrics: OfferExpiryMetrics = {
      processed: 0,
      expired: 0,
      skipped: 0,
      failedJobs: 0,
    };
    const dispatchQueue = { add: vi.fn().mockResolvedValue({ id: 'prog-1' }) };
    const dispatchRepository = {
      expireOfferIfPending: vi.fn().mockResolvedValue({
        expired: true,
        orderId: 'order-1',
        riderId: 'rider-1',
        orderStillReady: true,
      }),
    };

    await processOfferExpiryJob(
      { id: 'exp-1', data: { offerId: 'offer-1', orderId: 'order-1', riderId: 'rider-1' } },
      {
        dispatchRepository: dispatchRepository as never,
        dispatchQueue: dispatchQueue as never,
      },
      metrics,
    );

    expect(metrics.expired).toBe(1);
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'dispatch-order',
      { orderId: 'order-1', source: 'expiry_progression' },
      { jobId: 'dispatch_order-1_after_offer-1' },
    );
  });
});
