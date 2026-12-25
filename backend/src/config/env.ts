import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default('tomato-live'),
  JWT_AUDIENCE: z.string().default('tomato-live-api'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16),
  PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),
  EVAL_ENABLED: z.coerce.boolean().default(false),
  DISPATCH_RADIUS_METERS: z.coerce.number().positive().default(5000),
  OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
  RIDER_OFFLINE_AFTER_SECONDS: z.coerce.number().int().positive().default(60),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:3000'),
});

export const env = envSchema.parse(process.env);
