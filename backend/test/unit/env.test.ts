import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const validBaseEnv: Record<string, string> = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://tomato:tomato_dev_only@localhost:5432/tomato_live',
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
