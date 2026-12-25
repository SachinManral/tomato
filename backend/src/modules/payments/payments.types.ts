export const PAYMENT_WEBHOOK_EVENT_TYPES = ['payment.succeeded', 'payment.failed'] as const;

export type PaymentWebhookEventType = (typeof PAYMENT_WEBHOOK_EVENT_TYPES)[number];

export interface PaymentWebhookEvent {
  id: string;
  type: PaymentWebhookEventType;
  data: {
    order_id: string;
    amount: number;
    currency?: string;
  };
}

export interface PaymentWebhookResult {
  received: true;
  duplicate: boolean;
  payment_status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
}
===== PRETTIER: test/integration/core-domain-schema.test.ts =====