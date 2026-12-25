import { z } from 'zod';
import { isIP } from 'node:net';

const booleanFromEnv = (defaultValue: boolean) =>
  z.preprocess((val) => {
    if (val === undefined || val === '') {
      return defaultValue;
    }
    if (typeof val === 'boolean') {
      return val;
    }
    if (typeof val === 'string') {
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') {
        return true;
      }
      if (normalized === 'false' || normalized === '0') {
        return false;
      }
    }
    return val;
  }, z.boolean());

const urlWithProtocols = (protocols: readonly string[], label: string) =>
  z
    .string()
    .url()
    .refine(
      (value) => {
        try {
          const parsed = new URL(value);
          return protocols.includes(parsed.protocol);
        } catch {
          return false;
        }
      },
      { message: `${label} must use one of protocols: ${protocols.join(', ')}` },
    );

const PLACEHOLDER_SECRET_MARKERS = ['replace-with-', 'dev_only', 'local-secret'] as const;

function looksLikePlaceholderSecret(value: string): boolean {
  const lower = value.toLowerCase();
  return PLACEHOLDER_SECRET_MARKERS.some((marker) => lower.includes(marker));
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: urlWithProtocols(['postgres:', 'postgresql:'], 'DATABASE_URL'),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    DB_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
    DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
    REDIS_URL: urlWithProtocols(['redis:', 'rediss:'], 'REDIS_URL'),
    REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
    REDIS_COMMAND_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(3000),
    HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().min(200).max(10000).default(2000),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('tomato-live'),
    JWT_AUDIENCE: z.string().min(1).default('tomato-live-api'),
    JWT_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
    PAYMENT_WEBHOOK_SECRET: z
      .string()
      .min(16, 'PAYMENT_WEBHOOK_SECRET must be at least 16 characters'),
    PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(1).max(900).default(300),
    EVAL_ENABLED: booleanFromEnv(false),
    EVAL_ALLOWED_IPS: z.string().default(''),
    TRUST_REQUEST_ID_HEADER: booleanFromEnv(false),
    DISPATCH_RADIUS_METERS: z.coerce.number().positive().default(5000),
    OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
    RIDER_OFFLINE_AFTER_SECONDS: z.coerce.number().int().positive().default(60),
    LOCATION_HISTORY_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
    FRONTEND_ORIGIN: urlWithProtocols(['http:', 'https:'], 'FRONTEND_ORIGIN').default(
      'http://localhost:3000',
    ),
  })
  .superRefine((data, ctx) => {
    const evalAllowedIps = data.EVAL_ALLOWED_IPS.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (evalAllowedIps.some((ip) => isIP(ip) === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['EVAL_ALLOWED_IPS'],
        message: 'EVAL_ALLOWED_IPS must be a comma-separated list of IPv4 or IPv6 addresses',
      });
    }
    if (data.NODE_ENV === 'production') {
      if (data.JWT_SECRET.length < 43 || looksLikePlaceholderSecret(data.JWT_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must contain at least 256 bits of secret material in production',
        });
      }
      if (
        data.PAYMENT_WEBHOOK_SECRET.length < 32 ||
        looksLikePlaceholderSecret(data.PAYMENT_WEBHOOK_SECRET)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PAYMENT_WEBHOOK_SECRET'],
          message:
            'PAYMENT_WEBHOOK_SECRET must contain at least 256 bits of secret material and must not use a placeholder in production',
        });
      }
      if (data.EVAL_ENABLED && evalAllowedIps.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['EVAL_ALLOWED_IPS'],
          message: 'EVAL_ALLOWED_IPS is required when EVAL_ENABLED=true in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

export async function loadEnvFromProcess(): Promise<Env> {
  await import('dotenv/config');
  return parseEnv(process.env);
}
===== PRETTIER: src/modules/payments/payments.repository.ts =====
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
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFromProcess } from '../../src/config/env.js';
import { runMigrations } from '../../src/db/migrate.js';
import { verifyMigrations } from '../../src/db/migration-status.js';
import { closePostgresPool, createPostgresPool } from '../../src/plugins/postgres.js';

describe('Phase 1B.1 core domain schema integration', () => {
  let pool: Pool;
  let testSchema: string;

  beforeAll(async () => {
    const env = await loadEnvFromProcess();
    pool = createPostgresPool(env);
    testSchema = `core_schema_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await pool.query(`CREATE SCHEMA "${testSchema}"`);
  });

  afterAll(async () => {
    if (pool && testSchema) {
      await pool.query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
      await closePostgresPool(pool);
    }
  });

  it('applies all repository migrations in a custom schema and is idempotent on re-run', async () => {
    const first = await runMigrations({ pool, schema: testSchema });
    expect(first.applied.map((m) => m.version)).toEqual(['001', '002', '003', '004', '005', '006']);

    const second = await runMigrations({ pool, schema: testSchema });
    expect(second.applied).toEqual([]);
    expect(second.alreadyAppliedCount).toBe(6);

    const verified = await verifyMigrations({ pool, schema: testSchema });
    expect(verified.applied).toHaveLength(6);
    expect(verified.applied.map((m) => m.version)).toEqual([
      '001',
      '002',
      '003',
      '004',
      '005',
      '006',
    ]);

    const tablesResult = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [testSchema],
    );
    expect(tablesResult.rows.map((r) => r.tablename)).toEqual([
      'actors',
      'idempotency_keys',
      'menu_items',
      'order_events',
      'order_items',
      'orders',
      'outbox',
      'payment_webhook_events',
      'payments',
      'restaurants',
      'riders',
      'schema_migrations',
    ]);

    const indexesResult = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1`,
      [testSchema],
    );
    const indexNames = new Set(indexesResult.rows.map((r) => r.indexname));
    expect(indexNames.has('idx_actors_type_active')).toBe(true);
    expect(indexNames.has('idx_restaurants_active')).toBe(true);
    expect(indexNames.has('idx_riders_active_available')).toBe(true);
    expect(indexNames.has('idx_riders_location_gist')).toBe(true);
    expect(indexNames.has('idx_menu_items_restaurant_available')).toBe(true);
  });

  it('enforces actor types, profile matching, rider capacity invariants, and catalog constraints', async () => {
    const customerRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('customer') RETURNING id`,
    );
    const restaurantActorRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('restaurant') RETURNING id`,
    );
    const riderActorRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('rider') RETURNING id`,
    );

    const customerId = customerRes.rows[0]!.id;
    const restaurantActorId = restaurantActorRes.rows[0]!.id;
    const riderActorId = riderActorRes.rows[0]!.id;

    // Invalid actor_type rejected
    await expect(
      pool.query(`INSERT INTO "${testSchema}".actors (actor_type) VALUES ('promoter')`),
    ).rejects.toThrow();

    // Wrong actor/profile type combinations rejected
    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".restaurants (actor_id, name, address_line1, city, lat, lng)
         VALUES ($1, 'Bad Resto', '123 Main', 'Noida', 28.5, 77.3)`,
        [customerId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(`INSERT INTO "${testSchema}".riders (actor_id, capacity) VALUES ($1, 2)`, [
        restaurantActorId,
      ]),
    ).rejects.toThrow();

    // Valid restaurant profile
    const restaurantRes = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".restaurants (actor_id, name, address_line1, city, lat, lng)
       VALUES ($1, 'Tomato Kitchen', '10 Market Rd', 'Noida', 28.47, 77.50) RETURNING id`,
      [restaurantActorId],
    );
    const restaurantId = restaurantRes.rows[0]!.id;

    // Valid rider profile
    await pool.query(
      `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
       VALUES ($1, 2, 1, 1)`,
      [riderActorId],
    );

    // Rider capacity & load invariants
    const rider2 = await pool.query<{ id: string }>(
      `INSERT INTO "${testSchema}".actors (actor_type) VALUES ('rider') RETURNING id`,
    );
    const rider2Id = rider2.rows[0]!.id;

    await expect(
      pool.query(`INSERT INTO "${testSchema}".riders (actor_id, capacity) VALUES ($1, 0)`, [
        rider2Id,
      ]),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
         VALUES ($1, 2, -1, 0)`,
        [rider2Id],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".riders (actor_id, capacity, active_load, reserved_load)
         VALUES ($1, 2, 2, 1)`,
        [rider2Id],
      ),
    ).rejects.toThrow();

    // Menu item constraints (price_minor, currency, FK)
    await pool.query(
      `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
       VALUES ($1, 'Margherita Pizza', 24900, 'INR')`,
      [restaurantId],
    );

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Negative Item', -100, 'INR')`,
        [restaurantId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Bad Currency', 1000, 'inr')`,
        [restaurantId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO "${testSchema}".menu_items (restaurant_id, name, price_minor, currency)
         VALUES ($1, 'Orphan Item', 1000, 'INR')`,
        [randomUUID()],
      ),
    ).rejects.toThrow();

    // ON DELETE RESTRICT prevents cascading operational deletion
    await expect(
      pool.query(`DELETE FROM "${testSchema}".restaurants WHERE id = $1`, [restaurantId]),
    ).rejects.toThrow();
  });
});
===== PRETTIER: test/unit/env.test.ts =====
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const validBaseEnv: Record<string, string> = {
  NODE_ENV: 'development',
  DATABASE_URL: '***localhost:5432/tomato_live',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a-very-long-and-random-development-jwt-secret-value',
  PAYMENT_WEBHOOK_SECRET: 'a-valid-webhook-secret',
};

describe('parseEnv', () => {
  it('parses a valid configuration with expected defaults', () => {
    const env = parseEnv(validBaseEnv);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.HOST).toBe('0.0.0.0');
    expect(env.EVAL_ENABLED).toBe(false);
    expect(env.JWT_TOKEN_TTL_SECONDS).toBe(3600);
    expect(env.EVAL_ALLOWED_IPS).toBe('');
    expect(env.DB_POOL_MAX).toBe(20);
    expect(env.OFFER_TTL_SECONDS).toBe(30);
  });

  it('parses boolean environment variables accurately', () => {
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'false' }).EVAL_ENABLED).toBe(false);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'FALSE' }).EVAL_ENABLED).toBe(false);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: '0' }).EVAL_ENABLED).toBe(false);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: '' }).EVAL_ENABLED).toBe(false);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'true' }).EVAL_ENABLED).toBe(true);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'TRUE' }).EVAL_ENABLED).toBe(true);
    expect(parseEnv({ ...validBaseEnv, EVAL_ENABLED: '1' }).EVAL_ENABLED).toBe(true);
  });

  it('rejects invalid boolean strings for EVAL_ENABLED', () => {
    expect(() => parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'yes' })).toThrow(/EVAL_ENABLED/);
    expect(() => parseEnv({ ...validBaseEnv, EVAL_ENABLED: 'invalid' })).toThrow(/EVAL_ENABLED/);
  });

  it('validates token lifetime and exact evaluator IP allowlist entries', () => {
    expect(parseEnv({ ...validBaseEnv, JWT_TOKEN_TTL_SECONDS: '7200' }).JWT_TOKEN_TTL_SECONDS).toBe(
      7200,
    );
    expect(() => parseEnv({ ...validBaseEnv, JWT_TOKEN_TTL_SECONDS: '30' })).toThrow(
      /JWT_TOKEN_TTL_SECONDS/,
    );
    expect(parseEnv({ ...validBaseEnv, EVAL_ALLOWED_IPS: '127.0.0.1,::1' }).EVAL_ALLOWED_IPS).toBe(
      '127.0.0.1,::1',
    );
    expect(() => parseEnv({ ...validBaseEnv, EVAL_ALLOWED_IPS: '127.0.0.1/24' })).toThrow(
      /EVAL_ALLOWED_IPS/,
    );
  });

  it('requires a production-strength JWT secret and evaluator allowlist when eval is enabled', () => {
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'short-but-not-a-placeholder-value',
        EVAL_ENABLED: 'true',
      }),
    ).toThrow(/JWT_SECRET|EVAL_ALLOWED_IPS/);
    expect(
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'A'.repeat(43),
        PAYMENT_WEBHOOK_SECRET: 'W'.repeat(43),
        EVAL_ENABLED: 'true',
        EVAL_ALLOWED_IPS: '192.0.2.10',
      }).EVAL_ENABLED,
    ).toBe(true);
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'A'.repeat(43),
        PAYMENT_WEBHOOK_SECRET: 'W'.repeat(43),
        EVAL_ENABLED: 'true',
      }),
    ).toThrow(/EVAL_ALLOWED_IPS/);
  });

  it('fails fast on missing required variables without leaking secret values', () => {
    const secret = 'super-sensitive-jwt-secret-that-must-never-appear-in-error';
    let caughtError: Error | undefined;
    try {
      parseEnv({
        JWT_SECRET: secret,
      });
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError?.message).toContain('DATABASE_URL');
    expect(caughtError?.message).toContain('REDIS_URL');
    expect(caughtError?.message).toContain('PAYMENT_WEBHOOK_SECRET');
    expect(caughtError?.message).not.toContain(secret);
  });

  it('rejects invalid ports, URLs, and protocols', () => {
    expect(() => parseEnv({ ...validBaseEnv, PORT: '0' })).toThrow(/PORT/);
    expect(() => parseEnv({ ...validBaseEnv, PORT: '70000' })).toThrow(/PORT/);
    expect(() =>
      parseEnv({ ...validBaseEnv, DATABASE_URL: 'http://localhost:5432/tomato' }),
    ).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ ...validBaseEnv, REDIS_URL: 'http://localhost:6379' })).toThrow(
      /REDIS_URL/,
    );
  });

  it('bounds payment webhook timestamp tolerance and requires strong production signing material', () => {
    expect(
      parseEnv({ ...validBaseEnv, PAYMENT_WEBHOOK_TOLERANCE_SECONDS: '900' })
        .PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    ).toBe(900);
    expect(() => parseEnv({ ...validBaseEnv, PAYMENT_WEBHOOK_TOLERANCE_SECONDS: '0' })).toThrow(
      /PAYMENT_WEBHOOK_TOLERANCE_SECONDS/,
    );
    expect(() => parseEnv({ ...validBaseEnv, PAYMENT_WEBHOOK_TOLERANCE_SECONDS: '901' })).toThrow(
      /PAYMENT_WEBHOOK_TOLERANCE_SECONDS/,
    );
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'J'.repeat(43),
        PAYMENT_WEBHOOK_SECRET: 'short-secret',
      }),
    ).toThrow(/PAYMENT_WEBHOOK_SECRET/);
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'J'.repeat(43),
        PAYMENT_WEBHOOK_SECRET: 'replace-with-' + 'W'.repeat(40),
      }),
    ).toThrow(/PAYMENT_WEBHOOK_SECRET/);
  });

  it('rejects placeholder secrets in production mode', () => {
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'replace-with-a-long-random-local-secret',
        PAYMENT_WEBHOOK_SECRET: 'replace-with-a-webhook-signing-secret',
      }),
    ).toThrow(/JWT_SECRET/);
  });
});
===== PRETTIER: test/unit/migrations.test.ts =====
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertValidSchemaName,
  computeMigrationChecksum,
  loadMigrations,
  MigrationError,
} from '../../src/db/migration-loader.js';
import {
  getDefaultMigrationsDir,
  MIGRATION_ADVISORY_LOCK_KEY,
  runMigrations,
} from '../../src/db/migrate.js';
import { getMigrationStatus, verifyMigrations } from '../../src/db/migration-status.js';
import { assertDevResetAllowed, resetDevDatabase } from '../../src/db/reset-dev.js';
import { withTransaction } from '../../src/plugins/postgres.js';

describe('migration loader and validation', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function makeTempMigrationsDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'tomato-mig-unit-'));
    tempDirs.push(dir);
    return dir;
  }

  it('uses a valid two-integer PostgreSQL advisory lock key', () => {
    expect(Number.isInteger(MIGRATION_ADVISORY_LOCK_KEY.namespace)).toBe(true);
    expect(Number.isInteger(MIGRATION_ADVISORY_LOCK_KEY.lockId)).toBe(true);
    expect(MIGRATION_ADVISORY_LOCK_KEY.namespace).toBeGreaterThan(0);
    expect(MIGRATION_ADVISORY_LOCK_KEY.namespace).toBeLessThanOrEqual(2147483647);
    expect(MIGRATION_ADVISORY_LOCK_KEY.lockId).toBeGreaterThan(0);
  });

  it('validates PostgreSQL schema names against strict allowlist', () => {
    expect(assertValidSchemaName('public')).toBe('public');
    expect(assertValidSchemaName('tomato_app_1')).toBe('tomato_app_1');
    expect(() => assertValidSchemaName('public; DROP TABLE users')).toThrow(MigrationError);
    expect(() => assertValidSchemaName('Public')).toThrow(MigrationError);
    expect(() => assertValidSchemaName('')).toThrow(MigrationError);
  });

  it('normalizes CRLF and LF line endings when computing checksums', () => {
    const lf = 'SELECT 1;\nSELECT 2;\n';
    const crlf = 'SELECT 1;\r\nSELECT 2;\r\n';
    expect(computeMigrationChecksum(lf)).toBe(computeMigrationChecksum(crlf));
  });

  it('handles an empty migrations directory cleanly', async () => {
    const dir = await makeTempMigrationsDir();
    const loaded = await loadMigrations(dir);
    expect(loaded).toEqual([]);

    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const res = await runMigrations({
      pool: { connect: vi.fn().mockResolvedValue(client) } as never,
      migrationsDir: dir,
    });
    expect(res).toEqual({ applied: [], alreadyAppliedCount: 0 });
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('loads migrations in numeric order and detects no-transaction directive', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(
      path.join(dir, '002_idx.sql'),
      '-- migration: no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_x ON t(a);\n',
    );
    await writeFile(path.join(dir, '001_init.sql'), 'CREATE EXTENSION IF NOT EXISTS postgis;\n');

    const loaded = await loadMigrations(dir);
    expect(loaded.map((m) => m.version)).toEqual(['001', '002']);
    expect(loaded[0]?.transactional).toBe(true);
    expect(loaded[1]?.transactional).toBe(false);
  });

  it('rejects invalid filenames and duplicate migration versions', async () => {
    const invalidDir = await makeTempMigrationsDir();
    await writeFile(path.join(invalidDir, 'bad_name.sql'), 'SELECT 1;');
    await expect(loadMigrations(invalidDir)).rejects.toMatchObject({
      code: 'INVALID_MIGRATION_FILENAME',
    });

    const dupDir = await makeTempMigrationsDir();
    await writeFile(path.join(dupDir, '001_first.sql'), 'SELECT 1;');
    await writeFile(path.join(dupDir, '001_second.sql'), 'SELECT 2;');
    await expect(loadMigrations(dupDir)).rejects.toMatchObject({
      code: 'DUPLICATE_MIGRATION_VERSION',
    });
  });

  it('acquires two-int advisory lock, commits transactional migrations, and releases lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    const result = await runMigrations({
      pool: pool as never,
      migrationsDir: dir,
      schema: 'custom_app',
    });
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.version).toBe('001');
    expect(queries.some((q) => q.includes('pg_try_advisory_lock($1::int4, $2::int4)'))).toBe(true);
    expect(queries).toContain('SET search_path TO "custom_app", public');
    expect(queries.some((q) => q.includes('applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()'))).toBe(
      true,
    );
    expect(queries).toContain('BEGIN');
    expect(queries).toContain('COMMIT');
    expect(queries).toContain('RESET search_path');
    expect(queries.some((q) => q.includes('pg_advisory_unlock($1::int4, $2::int4)'))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('loads repository migrations in numeric order through the Phase 4 payment ledger migration', async () => {
    const repoMigrations = await loadMigrations(getDefaultMigrationsDir());
    expect(repoMigrations.map((m) => m.version)).toEqual([
      '001',
      '002',
      '003',
      '004',
      '005',
      '006',
    ]);
    expect(repoMigrations[1]?.filename).toBe('002_core_actors_restaurants_riders_catalog.sql');
    expect(repoMigrations[2]?.filename).toBe('003_rider_initial_locations.sql');
    expect(repoMigrations[3]?.filename).toBe('004_orders_idempotency_and_outbox.sql');
    expect(repoMigrations[4]?.filename).toBe('005_phase_3_order_integrity.sql');
    expect(repoMigrations[5]?.filename).toBe('006_payment_webhook_ledger.sql');
  });

  it('times out bounded advisory lock acquisition without running migrations or unlocking', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: false }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(client) } as never,
        migrationsDir: dir,
        lockTimeoutMs: 60,
        lockPollIntervalMs: 15,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_LOCK_TIMEOUT' });

    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(false);
    expect(queries.some((q) => q.includes('schema_migrations'))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back failed transactional migration, does not record it, and still unlocks advisory lock', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_bad.sql'), 'INVALID SQL SYNTAX;\n');

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('INVALID SQL SYNTAX')) {
          throw new Error('syntax error at or near "INVALID"');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    await expect(runMigrations({ pool: pool as never, migrationsDir: dir })).rejects.toMatchObject({
      code: 'MIGRATION_FAILED',
    });
    expect(queries).toContain('ROLLBACK');
    expect(queries.some((q) => q.includes('INSERT INTO'))).toBe(false);
    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('runs non-transactional migrations without BEGIN/COMMIT and does not record on failure', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(
      path.join(dir, '001_notx.sql'),
      '-- migration: no-transaction\nCREATE INDEX CONCURRENTLY idx_fail ON missing(id);\n',
    );

    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim());
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('CREATE INDEX CONCURRENTLY')) {
          throw new Error('relation "missing" does not exist');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(client) } as never,
        migrationsDir: dir,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_FAILED' });

    expect(queries).not.toContain('BEGIN');
    expect(queries).not.toContain('COMMIT');
    expect(queries.some((q) => q.includes('INSERT INTO'))).toBe(false);
    expect(queries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
  });

  it('detects checksum mismatch and missing migration files', async () => {
    const dir = await makeTempMigrationsDir();
    await writeFile(path.join(dir, '001_init.sql'), 'SELECT 1;\n');

    const mismatchClient = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('FROM "public".schema_migrations')) {
          return {
            rows: [
              {
                version: '001',
                name: 'init',
                checksum: '0'.repeat(64),
                execution_ms: 5,
                applied_at: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    await expect(
      runMigrations({
        pool: { connect: vi.fn().mockResolvedValue(mismatchClient) } as never,
        migrationsDir: dir,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION_CHECKSUM_MISMATCH' });

    const missingPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ oid: 'schema_migrations' }] };
        }
        return {
          rows: [
            {
              version: '999',
              name: 'deleted',
              checksum: '0'.repeat(64),
              execution_ms: 5,
              applied_at: new Date(),
            },
          ],
        };
      }),
    };
    const report = await getMigrationStatus({ pool: missingPool as never, migrationsDir: dir });
    expect(report.missingFromDisk).toEqual([{ version: '999', name: 'deleted' }]);
    await expect(
      verifyMigrations({ pool: missingPool as never, migrationsDir: dir }),
    ).rejects.toMatchObject({
      code: 'MIGRATION_VERIFICATION_FAILED',
    });
  });

  it('enforces reset safety at both assertDevResetAllowed and resetDevDatabase boundary', async () => {
    const querySpy = vi.fn();
    const fakePool = { query: querySpy, connect: vi.fn() };

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: { NODE_ENV: 'production', DATABASE_URL: '***localhost:5432/db' },
        rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: { NODE_ENV: 'development', DATABASE_URL: '***localhost:5432/db' },
        rawEnv: {},
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    await expect(
      resetDevDatabase({
        pool: fakePool as never,
        env: {
          NODE_ENV: 'development',
          DATABASE_URL: '***prod.db.example.com:5432/db',
        },
        rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_RESET_BLOCKED' });

    expect(querySpy).not.toHaveBeenCalled();

    expect(() =>
      assertDevResetAllowed(
        { NODE_ENV: 'test', DATABASE_URL: '***127.0.0.1:5432/db' },
        { ALLOW_DEV_DB_RESET: 'true' },
      ),
    ).not.toThrow();

    const localClient = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const localPool = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      connect: vi.fn().mockResolvedValue(localClient),
    };

    await resetDevDatabase({
      pool: localPool as never,
      env: { NODE_ENV: 'test', DATABASE_URL: '***localhost:5432/db' },
      rawEnv: { ALLOW_DEV_DB_RESET: 'true' },
      schema: 'public',
    });
    expect(localPool.query).toHaveBeenCalledWith('DROP SCHEMA IF EXISTS "public" CASCADE');
    expect(localPool.query).toHaveBeenCalledWith('CREATE SCHEMA "public"');
  });

  it('commits and rolls back cleanly in withTransaction', async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };

    const value = await withTransaction(pool, async () => 42);
    expect(value).toBe(42);
    expect(queries).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledTimes(1);

    queries.length = 0;
    await expect(
      withTransaction(pool, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledTimes(2);
  });
});
