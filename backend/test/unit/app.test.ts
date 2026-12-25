import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { AppError } from '../../src/common/errors/app-error.js';
import { createTestEnv } from '../helpers/test-env.js';

describe('Fastify application foundation', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('returns 200 on /health even when dependencies are down', async () => {
    const app = await buildApp({
      env: createTestEnv(),
      postgresProbe: async () => ({ ok: false, error: 'down' }),
      redisProbe: async () => ({ ok: false, error: 'down' }),
    });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'tomato-live-api' });
    expect(response.headers['x-request-id']).toMatch(/^req_/);
  });

  it('returns 200 on /ready when PostgreSQL and Redis are healthy', async () => {
    const app = await buildApp({
      env: createTestEnv(),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      dependencies: { postgres: 'ok', redis: 'ok' },
    });
  });

  it('returns 503 on /ready when a required dependency is unavailable without leaking details', async () => {
    const app = await buildApp({
      env: createTestEnv(),
      postgresProbe: async () => ({ ok: false, error: 'postgres://secret@host:5432/db' }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'not_ready',
      dependencies: { postgres: 'unavailable', redis: 'ok' },
    });
    expect(response.body).not.toContain('postgres://');
  });

  it('echoes valid x-request-id and replaces unsafe ones', async () => {
    const app = await buildApp({
      env: createTestEnv(),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(app);

    const validRes = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'trace_abc-123' },
    });
    expect(validRes.headers['x-request-id']).toBe('trace_abc-123');

    const unsafeRes = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'invalid\r\nheader' },
    });
    expect(unsafeRes.headers['x-request-id']).toMatch(/^req_/);
  });

  it('maps 404, validation errors, AppError, and unexpected errors to the standard envelope', async () => {
    const app = await buildApp({
      env: createTestEnv({ NODE_ENV: 'production' }),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(app);

    app.post(
      '/test-validation',
      {
        schema: {
          body: {
            type: 'object',
            required: ['count'],
            properties: { count: { type: 'integer', minimum: 1 } },
          },
        },
      },
      async () => ({ ok: true }),
    );

    app.get('/test-app-error', async () => {
      throw new AppError('IDEMPOTENCY_KEY_REUSED', 'Key already used', 409, [{ key: 'abc' }]);
    });

    app.get('/test-crash', async () => {
      throw new Error('Internal secret database string');
    });

    const notFoundRes = await app.inject({ method: 'GET', url: '/does-not-exist' });
    expect(notFoundRes.statusCode).toBe(404);
    expect(notFoundRes.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        request_id: notFoundRes.headers['x-request-id'],
        details: [],
      },
    });

    const validationRes = await app.inject({
      method: 'POST',
      url: '/test-validation',
      payload: { count: 0 },
    });
    expect(validationRes.statusCode).toBe(400);
    expect(validationRes.json().error.code).toBe('VALIDATION_ERROR');
    expect(validationRes.json().error.request_id).toBe(validationRes.headers['x-request-id']);
    expect(validationRes.json().error.details.length).toBeGreaterThan(0);

    const appErrRes = await app.inject({ method: 'GET', url: '/test-app-error' });
    expect(appErrRes.statusCode).toBe(409);
    expect(appErrRes.json()).toEqual({
      error: {
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'Key already used',
        request_id: appErrRes.headers['x-request-id'],
        details: [{ key: 'abc' }],
      },
    });

    const crashRes = await app.inject({ method: 'GET', url: '/test-crash' });
    expect(crashRes.statusCode).toBe(500);
    expect(crashRes.json()).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        request_id: crashRes.headers['x-request-id'],
        details: [],
      },
    });
    expect(crashRes.body).not.toContain('Internal secret database string');
    expect(crashRes.body).not.toContain('stack');
  });
});
