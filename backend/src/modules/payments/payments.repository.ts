import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { withTransaction } from '../../plugins/postgres.js';
import type { PaymentStatus } from '../orders/orders.types.js';
import type { PaymentWebhookEvent, PaymentWebhookResult } from './payments.types.js';

interface OrderPaymentRow {
  id: string;
  payment_status: PaymentStatus;
  total_minor: number;
  currency: string;
  status: string;
}

interface PaymentRow {
  id: string;
  status: PaymentStatus;
  amount_minor: number;
  currency: string;
}

interface ExistingEventRow {
  payload_hash: string;
  order_id: string;
}

function paymentEventHash(event: PaymentWebhookEvent): string {
  const normalized = JSON.stringify([
    event.id,
    event.type,
    event.data.order_id,
    event.data.amount,
    event.data.currency ?? null,
  ]);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function chooseCurrentStatus(
  orderStatus: PaymentStatus,
  paymentStatus: PaymentStatus,
): PaymentStatus {
  if (orderStatus === 'REFUNDED' || paymentStatus === 'REFUNDED') return 'REFUNDED';
  if (orderStatus === 'SUCCEEDED' || paymentStatus === 'SUCCEEDED') return 'SUCCEEDED';
  if (orderStatus === 'FAILED' || paymentStatus === 'FAILED') return 'FAILED';
  return 'PENDING';
}

export class PaymentsRepository {
  constructor(private readonly pool: Pick<Pool, 'connect'>) {}

  async processWebhook(event: PaymentWebhookEvent): Promise<PaymentWebhookResult> {
    const payloadHash = paymentEventHash(event);

    return withTransaction(this.pool, async (client) => {
      const orderResult = await client.query<OrderPaymentRow>(
        'SELECT id, payment_status, total_minor, currency, status FROM orders WHERE id = $1 FOR UPDATE',
        [event.data.order_id],
      );
      const order = orderResult.rows[0];

      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      }

      const previousEventResult = await client.query<ExistingEventRow>(
        'SELECT e.payload_hash, p.order_id FROM payment_webhook_events e JOIN payments p ON p.id = e.payment_id WHERE e.provider_event_id = $1',
        [event.id],
      );
      const previousEvent = previousEventResult.rows[0];

      if (previousEvent) {
        if (previousEvent.payload_hash !== payloadHash || previousEvent.order_id !== order.id) {
          throw new AppError(
            'WEBHOOK_EVENT_ID_REUSED',
            'Webhook event ID was already used with a different event',
            409,
          );
        }
        return {
          received: true,
          duplicate: true,
          payment_status: order.payment_status,
        };
      }

      if (event.data.amount !== order.total_minor) {
        throw new AppError(
          'PAYMENT_AMOUNT_MISMATCH',
          'Webhook amount does not match the order total in minor currency units',
          409,
        );
      }

      const orderCurrency = order.currency.trim();
      if (event.data.currency && event.data.currency !== orderCurrency) {
        throw new AppError(
          'PAYMENT_CURRENCY_MISMATCH',
          'Webhook currency does not match the order currency',
          409,
        );
      }

      const paymentResult = await client.query<PaymentRow>(
        'SELECT id, status, amount_minor, currency FROM payments WHERE order_id = $1 FOR UPDATE',
        [order.id],
      );

      let payment = paymentResult.rows[0];
      if (!payment) {
        const inserted = await client.query<PaymentRow>(
          "INSERT INTO payments (order_id, provider, amount_minor, currency, status) VALUES ($1, 'mock', $2, $3, 'PENDING') RETURNING id, status, amount_minor, currency",
          [order.id, order.total_minor, orderCurrency],
        );
        payment = inserted.rows[0];
      }

      if (!payment) {
        throw new AppError(
          'PAYMENT_RECORD_UNAVAILABLE',
          'Payment record could not be created',
          503,
        );
      }
      if (payment.amount_minor !== order.total_minor || payment.currency.trim() !== orderCurrency) {
        throw new AppError(
          'PAYMENT_RECORD_MISMATCH',
          'Existing payment record does not match the order amount and currency',
          409,
        );
      }

      const currentStatus = chooseCurrentStatus(order.payment_status, payment.status);
      let nextStatus: PaymentStatus = currentStatus;

      if (event.type === 'payment.succeeded' && currentStatus !== 'REFUNDED') {
        nextStatus = 'SUCCEEDED';
      } else if (event.type === 'payment.failed' && currentStatus === 'PENDING') {
        nextStatus = 'FAILED';
      }

      const eventInsert = await client.query<{ provider_event_id: string }>(
        'INSERT INTO payment_webhook_events (provider_event_id, payment_id, event_type, amount_minor, currency, payload_hash) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (provider_event_id) DO NOTHING RETURNING provider_event_id',
        [event.id, payment.id, event.type, event.data.amount, orderCurrency, payloadHash],
      );

      if (eventInsert.rows.length === 0) {
        const collision = await client.query<ExistingEventRow>(
          'SELECT e.payload_hash, p.order_id FROM payment_webhook_events e JOIN payments p ON p.id = e.payment_id WHERE e.provider_event_id = $1',
          [event.id],
        );
        const existing = collision.rows[0];

        if (existing?.payload_hash === payloadHash && existing.order_id === order.id) {
          return {
            received: true,
            duplicate: true,
            payment_status: order.payment_status,
          };
        }
        throw new AppError(
          'WEBHOOK_EVENT_ID_REUSED',
          'Webhook event ID was already used with a different event',
          409,
        );
      }

      if (payment.status !== nextStatus) {
        await client.query('UPDATE payments SET status = $1, updated_at = NOW() WHERE id = $2', [
          nextStatus,
          payment.id,
        ]);
      }

      if (order.payment_status !== nextStatus) {
        await client.query(
          'UPDATE orders SET payment_status = $1, version = version + 1, updated_at = NOW() WHERE id = $2',
          [nextStatus, order.id],
        );
      }

      if (currentStatus !== nextStatus) {
        await client.query(
          "INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload) VALUES ($1, $2, 'order', $1, $3::jsonb)",
          [
            order.id,
            nextStatus === 'SUCCEEDED' && order.status === 'CANCELLED'
              ? 'payment.succeeded_after_cancellation'
              : nextStatus === 'SUCCEEDED'
                ? 'payment.succeeded'
                : 'payment.failed',
            JSON.stringify({
              order_id: order.id,
              payment_id: payment.id,
              provider_event_id: event.id,
              previous_status: currentStatus,
              payment_status: nextStatus,
              amount_minor: order.total_minor,
              currency: orderCurrency,
            }),
          ],
        );
      }

      return {
        received: true,
        duplicate: false,
        payment_status: nextStatus,
      };
    });
  }
}
===== PRETTIER: src/modules/payments/payments.routes.ts =====