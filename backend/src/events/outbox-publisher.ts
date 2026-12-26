import type { Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { withTransaction } from '../plugins/postgres.js';
import type { DispatchOrderJobData } from './queues.js';

export interface OutboxRow {
  id: string;
  order_id: string | null;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  created_at: Date;
  publish_attempts: number;
}

export interface OutboxPollStats {
  claimedCount: number;
  publishedCount: number;
  failedCount: number;
  pendingBacklogCount: number;
  oldestPendingAgeMs: number;
}

export interface OutboxPublisherOptions {
  pool: Pick<Pool, 'query' | 'connect'>;
  dispatchQueue: Pick<Queue<DispatchOrderJobData>, 'add'>;
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  batchSize?: number;
  claimLeaseSeconds?: number;
  pollIntervalMs?: number;
}

export function sanitizeJobIdPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export class OutboxPublisher {
  private readonly batchSize: number;
  private readonly claimLeaseSeconds: number;
  private readonly pollIntervalMs: number;
  private running = false;
  private timer: NodeJS.Timeout | undefined;
  private inFlightPoll: Promise<OutboxPollStats> | null = null;

  constructor(private readonly options: OutboxPublisherOptions) {
    this.batchSize = options.batchSize ?? 50;
    this.claimLeaseSeconds = options.claimLeaseSeconds ?? 30;
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
  }

  async pollOnce(): Promise<OutboxPollStats> {
    const claimed = await withTransaction(this.options.pool, async (client) => {
      const selected = await client.query<{ id: string }>(
        `SELECT id
         FROM outbox
         WHERE published_at IS NULL
           AND (locked_until IS NULL OR locked_until < NOW())
         ORDER BY created_at ASC, id ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [this.batchSize],
      );

      if (selected.rows.length === 0) {
        return [] as OutboxRow[];
      }

      const ids = selected.rows.map((row) => row.id);
      const updated = await client.query<OutboxRow>(
        `UPDATE outbox
         SET locked_until = NOW() + ($2 * INTERVAL '1 second'),
             publish_attempts = publish_attempts + 1
         WHERE id = ANY($1::uuid[])
         RETURNING id, order_id, event_type, aggregate_type, aggregate_id, payload, created_at, publish_attempts`,
        [ids, this.claimLeaseSeconds],
      );

      return updated.rows;
    });

    let publishedCount = 0;
    let failedCount = 0;

    for (const row of claimed) {
      try {
        await this.publishEvent(row);
        await this.options.pool.query(
          `UPDATE outbox
           SET published_at = NOW(),
               locked_until = NULL,
               last_error = NULL
           WHERE id = $1
             AND published_at IS NULL`,
          [row.id],
        );
        publishedCount += 1;
      } catch (err) {
        failedCount += 1;
        const message = err instanceof Error ? err.message : 'Unknown outbox publish error';
        const backoffSeconds = Math.min(60, Math.pow(2, Math.min(6, row.publish_attempts)));
        await this.options.pool.query(
          `UPDATE outbox
           SET locked_until = NOW() + ($2 * INTERVAL '1 second'),
               last_error = $3
           WHERE id = $1
             AND published_at IS NULL`,
          [row.id, backoffSeconds, message.slice(0, 500)],
        );
        this.options.logger?.error(
          {
            outbox_id: row.id,
            event_type: row.event_type,
            publish_attempts: row.publish_attempts,
            backoff_seconds: backoffSeconds,
            err: { message },
          },
          'Failed to publish outbox event',
        );
      }
    }

    const backlogResult = await this.options.pool.query<{
      pending_count: string;
      oldest_age_ms: string | null;
    }>(
      `SELECT COUNT(*)::text AS pending_count,
              EXTRACT(EPOCH FROM (NOW() - MIN(created_at))) * 1000 AS oldest_age_ms
       FROM outbox
       WHERE published_at IS NULL`,
    );
    const pendingBacklogCount = Number(backlogResult.rows[0]?.pending_count ?? 0);
    const oldestPendingAgeMs = Math.max(
      0,
      Math.round(Number(backlogResult.rows[0]?.oldest_age_ms ?? 0)),
    );

    if (claimed.length > 0 || pendingBacklogCount > 0) {
      this.options.logger?.debug(
        {
          claimed_count: claimed.length,
          published_count: publishedCount,
          failed_count: failedCount,
          pending_backlog_count: pendingBacklogCount,
          oldest_pending_age_ms: oldestPendingAgeMs,
        },
        'Outbox poll cycle completed',
      );
    }

    return {
      claimedCount: claimed.length,
      publishedCount,
      failedCount,
      pendingBacklogCount,
      oldestPendingAgeMs,
    };
  }

  private async publishEvent(row: OutboxRow): Promise<void> {
    if (row.event_type === 'order.status.transition' && row.payload['new_status'] === 'READY') {
      const orderId =
        typeof row.payload['order_id'] === 'string'
          ? row.payload['order_id']
          : (row.order_id ?? row.aggregate_id);
      const version =
        typeof row.payload['version'] === 'number' || typeof row.payload['version'] === 'string'
          ? String(row.payload['version'])
          : row.id;

      await this.options.dispatchQueue.add(
        'dispatch-order',
        {
          orderId,
          source: 'outbox',
          outboxId: row.id,
        },
        {
          jobId: `dispatch_${sanitizeJobIdPart(orderId)}_v${sanitizeJobIdPart(version)}`,
        },
      );
      return;
    }

    if (row.event_type === 'order.offer.expired') {
      if (row.payload['order_still_ready'] === true) {
        const orderId =
          typeof row.payload['order_id'] === 'string'
            ? row.payload['order_id']
            : (row.order_id ?? row.aggregate_id);
        const offerId =
          typeof row.payload['offer_id'] === 'string' ? row.payload['offer_id'] : row.id;

        await this.options.dispatchQueue.add(
          'dispatch-order',
          {
            orderId,
            source: 'expiry_progression',
            outboxId: row.id,
          },
          {
            jobId: `dispatch_${sanitizeJobIdPart(orderId)}_after_${sanitizeJobIdPart(offerId)}`,
          },
        );
      }
      return;
    }

    const handledAuditEvents = new Set([
      'order.created',
      'order.status.transition',
      'order.assigned',
      'payment.succeeded',
      'payment.failed',
      'payment.refunded',
    ]);

    if (!handledAuditEvents.has(row.event_type)) {
      this.options.logger?.warn(
        { outbox_id: row.id, event_type: row.event_type },
        'Unhandled outbox event type acknowledged without queue routing',
      );
    }
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.scheduleNext(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.inFlightPoll) {
      await this.inFlightPoll.catch(() => undefined);
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) {
      return;
    }
    this.timer = setTimeout(() => {
      this.inFlightPoll = this.pollOnce()
        .catch((err) => {
          const message = err instanceof Error ? err.message : 'Unknown outbox error';
          this.options.logger?.error({ err: { message } }, 'Outbox poll loop error');
          return {
            claimedCount: 0,
            publishedCount: 0,
            failedCount: 0,
            pendingBacklogCount: 0,
            oldestPendingAgeMs: 0,
          };
        })
        .finally(() => {
          this.inFlightPoll = null;
          if (this.running) {
            this.scheduleNext(this.pollIntervalMs);
          }
        });
    }, delayMs);
    this.timer.unref?.();
  }
}
