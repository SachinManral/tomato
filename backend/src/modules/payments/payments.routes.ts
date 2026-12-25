import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { TextDecoder } from 'node:util';
import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';
import { PaymentsRepository } from './payments.repository.js';
import { parsePaymentWebhookEvent } from './payments.schemas.js';
import { verifyPaymentWebhookSignature } from './payments.signature.js';

const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;

export async function registerPaymentRoutes(
  app: FastifyInstance,
  options: {
    pool: Pick<Pool, 'connect'>;
    env: Pick<Env, 'PAYMENT_WEBHOOK_SECRET' | 'PAYMENT_WEBHOOK_TOLERANCE_SECONDS'>;
  },
): Promise<void> {
  // This parser override is scoped to the payment plugin so normal API routes
  // continue using Fastify's standard JSON parser.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT_BYTES },
    (_request, body, done) => done(null, Buffer.isBuffer(body) ? body : Buffer.from(body)),
  );

  // Event validation is performed by the strict Zod schema after signature verification.
  // Keep Fastify's OpenAPI schema for documentation without parsing signed bytes first.
  app.setValidatorCompiler(() => () => true);
  const repository = new PaymentsRepository(options.pool);

  app.post('/api/payments/webhook', {
    bodyLimit: WEBHOOK_BODY_LIMIT_BYTES,
    schema: {
      summary: 'Verify and process a signed mock payment webhook',
      description:
        'Verifies X-Signature against the exact raw JSON bytes before parsing the event. No bearer token is used.',
      security: [],
      headers: {
        type: 'object',
        required: ['x-signature'],
        properties: {
          'x-signature': {
            type: 'string',
            pattern: '^t=(0|[1-9][0-9]{0,11}),v1=[a-fA-F0-9]{64}$',
          },
        },
      },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'type', 'data'],
        properties: {
          id: {
            type: 'string',
            minLength: 1,
            maxLength: 128,
            pattern: '^[A-Za-z0-9._:-]+$',
          },
          type: { type: 'string', enum: ['payment.succeeded', 'payment.failed'] },
          data: {
            type: 'object',
            additionalProperties: false,
            required: ['order_id', 'amount'],
            properties: {
              order_id: { type: 'string', format: 'uuid' },
              amount: { type: 'integer', minimum: 0, maximum: 2147483647 },
              currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            },
          },
        },
      },
      response: {
        200: {
          type: 'object',
          required: ['received', 'duplicate', 'payment_status'],
          properties: {
            received: { type: 'boolean' },
            duplicate: { type: 'boolean' },
            payment_status: {
              type: 'string',
              enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'],
            },
          },
        },
      },
    },
    handler: async (request, reply) => {
      const rawBody = request.body;
      if (!Buffer.isBuffer(rawBody)) {
        throw new AppError('INVALID_WEBHOOK_BODY', 'Webhook body must be JSON bytes', 400);
      }

      verifyPaymentWebhookSignature({
        signatureHeader: request.headers['x-signature'],
        rawBody,
        secret: options.env.PAYMENT_WEBHOOK_SECRET,
        toleranceSeconds: options.env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
      });

      let decodedText: string;
      try {
        decodedText = new TextDecoder('utf-8', { fatal: true }).decode(rawBody);
      } catch {
        throw new AppError(
          'INVALID_WEBHOOK_ENCODING',
          'Webhook body must contain valid UTF-8',
          400,
        );
      }

      let decoded: unknown;
      try {
        decoded = JSON.parse(decodedText);
      } catch {
        throw new AppError('INVALID_WEBHOOK_JSON', 'Webhook body is not valid JSON', 400);
      }

      const event = parsePaymentWebhookEvent(decoded);
      const result = await repository.processWebhook(event);
      return reply.code(200).send(result);
    },
  });
}
===== PRETTIER: src/modules/payments/payments.schemas.ts =====