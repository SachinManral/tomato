import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';

const SIGNATURE_PATTERN = /^t=(0|[1-9]\d{0,11}),v1=([a-f0-9]{64})$/i;

export interface VerifyPaymentWebhookSignatureOptions {
  signatureHeader: string | string[] | undefined;
  rawBody: Buffer;
  secret: string;
  toleranceSeconds: number;
  nowUnixSeconds?: number;
}

export function verifyPaymentWebhookSignature(
  options: VerifyPaymentWebhookSignatureOptions,
): number {
  const { signatureHeader, rawBody, secret, toleranceSeconds } = options;

  if (typeof signatureHeader !== 'string' || !Buffer.isBuffer(rawBody)) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature is invalid', 401);
  }

  const match = SIGNATURE_PATTERN.exec(signatureHeader);
  if (!match) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature is invalid', 401);
  }

  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp)) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature is invalid', 401);
  }

  const nowUnixSeconds = options.nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowUnixSeconds - timestamp) > toleranceSeconds) {
    throw new AppError(
      'WEBHOOK_TIMESTAMP_EXPIRED',
      'Webhook signature timestamp is outside the allowed tolerance',
      401,
    );
  }

  const expected = createHmac('sha256', secret)
    .update(String(timestamp) + '.', 'utf8')
    .update(rawBody)
    .digest();
  const supplied = Buffer.from(match[2]!, 'hex');

  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature is invalid', 401);
  }

  return timestamp;
}
