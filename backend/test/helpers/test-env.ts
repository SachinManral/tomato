import type { Env } from '../../src/config/env.js';

export function createTestEnv(overrides: Partial<Env> = {}): Env {
  return {
    NODE_ENV: 'test',
    PORT: 4000,
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://tomato:tomato_dev_only@localhost:5432/tomato_live',
    DB_POOL_MAX: 5,
    DB_IDLE_TIMEOUT_MS: 5000,
    DB_CONNECT_TIMEOUT_MS: 2000,
    REDIS_URL: 'redis://localhost:6379',
    REDIS_CONNECT_TIMEOUT_MS: 2000,
    REDIS_COMMAND_TIMEOUT_MS: 2000,
    HEALTH_CHECK_TIMEOUT_MS: 1000,
    SHUTDOWN_TIMEOUT_MS: 3000,
    JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-chars-long',
    JWT_ISSUER: 'tomato-live',
    JWT_AUDIENCE: 'tomato-live-api',
    JWT_TOKEN_TTL_SECONDS: 3600,
    PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-16',
    PAYMENT_WEBHOOK_TOLERANCE_SECONDS: 300,
    EVAL_ENABLED: false,
    EVAL_ALLOWED_IPS: '',
    TRUST_REQUEST_ID_HEADER: false,
    DISPATCH_RADIUS_METERS: 5000,
    OFFER_TTL_SECONDS: 30,
    RIDER_OFFLINE_AFTER_SECONDS: 60,
    LOCATION_HISTORY_RETENTION_DAYS: 7,
    FRONTEND_ORIGIN: 'http://localhost:3000',
    ...overrides,
  };
}
