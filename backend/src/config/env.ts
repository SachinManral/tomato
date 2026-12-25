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
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(60000).default(500),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
    OUTBOX_CLAIM_LEASE_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    DISPATCH_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
    EXPIRY_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
    DISPATCH_MAX_RETRY_DELAY_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
    DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(20),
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
