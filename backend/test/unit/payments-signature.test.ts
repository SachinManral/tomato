import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/common/errors/app-error.js';
import { verifyPaymentWebhookSignature } from '../../src/modules/payments/payments.signature.js';

const secret = 'unit-test-webhook-signing-secret';

function signature(rawBody: Buffer, timestamp: number): string {
  const digest = createHmac('sha256', secret)
    .update(String(timestamp) + '.', 'utf8')
    .update(rawBody)
    .digest('hex');
  return 't=' + timestamp + ',v1=' + digest;
}

describe('payment webhook signature verification', () => {
  const now = 1_766_649_600;
  const rawBody = Buffer.from('{"id":"evt_1","type":"payment.succeeded"}', 'utf8');

  it('validates the HMAC over timestamp and exact raw body bytes', () => {
    expect(
      verifyPaymentWebhookSignature({
        signatureHeader: signature(rawBody, now),
        rawBody,
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toBe(now);
  });

  it('rejects an altered body and malformed signatures', () => {
    const signed = signature(rawBody, now);
    expect(() =>
      verifyPaymentWebhookSignature({
        signatureHeader: signed,
        rawBody: Buffer.from(rawBody.toString('utf8') + ' ', 'utf8'),
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toThrow(AppError);

    expect(() =>
      verifyPaymentWebhookSignature({
        signatureHeader: 't=' + now + ',v1=not-a-signature',
        rawBody,
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toThrow(AppError);
  });

  it('rejects non-canonical timestamps and duplicate signature headers', () => {
    expect(() =>
      verifyPaymentWebhookSignature({
        signatureHeader: 't=0' + now + ',v1=' + signature(rawBody, now).split(',v1=')[1],
        rawBody,
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toThrow(AppError);
    expect(() =>
      verifyPaymentWebhookSignature({
        signatureHeader: signature(rawBody, now - 301),
        rawBody,
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toThrow(/outside the allowed tolerance/);

    expect(() =>
      verifyPaymentWebhookSignature({
        signatureHeader: [signature(rawBody, now)],
        rawBody,
        secret,
        toleranceSeconds: 300,
        nowUnixSeconds: now,
      }),
    ).toThrow(AppError);
  });
});
