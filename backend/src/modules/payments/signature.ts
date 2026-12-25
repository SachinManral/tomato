import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';

export function verifyPaymentSignature(input: {
  rawBody: Buffer;
  header: string | undefined;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds: number;
}): void {
  const match = input.header?.match(/^t=(\d+),v1=([a-f0-9]{64})$/i);
  if (!match || !match[1] || !match[2]) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Missing or malformed X-Signature header', 401);
  }

  const timestamp = Number(match[1]);
  const suppliedHex = match[2];
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > input.toleranceSeconds) {
    throw new AppError(
      'WEBHOOK_TIMESTAMP_EXPIRED',
      'Webhook timestamp is outside the accepted tolerance',
      401,
    );
  }

  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), input.rawBody]);
  const expected = createHmac('sha256', input.secret).update(signedPayload).digest();
  const supplied = Buffer.from(suppliedHex, 'hex');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new AppError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed', 401);
  }
}
