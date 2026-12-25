import { ValidationError } from '../../common/errors/app-error.js';
import { z } from 'zod';
import { PAYMENT_WEBHOOK_EVENT_TYPES, type PaymentWebhookEvent } from './payments.types.js';

const paymentWebhookEventSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/),
    type: z.enum(PAYMENT_WEBHOOK_EVENT_TYPES),
    data: z
      .object({
        order_id: z.string().uuid(),
        amount: z.number().int().min(0).max(2_147_483_647),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
      })
      .strict(),
  })
  .strict();

export function parsePaymentWebhookEvent(value: unknown): PaymentWebhookEvent {
  const parsed = paymentWebhookEventSchema.safeParse(value);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new ValidationError('Payment webhook event is invalid', details);
  }
  return parsed.data;
}
===== PRETTIER: src/modules/payments/payments.types.ts =====