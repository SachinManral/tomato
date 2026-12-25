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