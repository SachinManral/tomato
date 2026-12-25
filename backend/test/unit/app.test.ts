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

  it('refuses evaluator startup without PostgreSQL transactions and Redis rate limiting', async () => {
    await expect(
      buildApp({ env: createTestEnv({ EVAL_ENABLED: true }), logger: false }),
    ).rejects.toThrow(
      'Evaluator provisioning requires PostgreSQL transactions and Redis rate limits',
    );
  });

  it('serves the OpenAPI document and Swagger UI at /docs', async () => {
    const app = await buildApp({ env: createTestEnv(), logger: false });
    apps.push(app);

    const ui = await app.inject({ method: 'GET', url: '/docs' });
    const spec = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
    expect(spec.statusCode).toBe(200);
    expect(spec.json().openapi).toBe('3.0.3');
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

  it('ignores untrusted x-request-id by default and trusts valid ones when enabled', async () => {
    const untrustedApp = await buildApp({
      env: createTestEnv({ TRUST_REQUEST_ID_HEADER: false }),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(untrustedApp);

    const untrustedRes = await untrustedApp.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'spoofed-id-123' },
    });
    expect(untrustedRes.headers['x-request-id']).toMatch(/^req_/);
    expect(untrustedRes.headers['x-request-id']).not.toBe('spoofed-id-123');

    const trustedApp = await buildApp({
      env: createTestEnv({ TRUST_REQUEST_ID_HEADER: true }),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(trustedApp);

    const validRes = await trustedApp.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'trace_abc-123' },
    });
    expect(validRes.headers['x-request-id']).toBe('trace_abc-123');

    const unsafeRes = await trustedApp.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'invalid\r\nheader' },
    });
    expect(unsafeRes.headers['x-request-id']).toMatch(/^req_/);
  });

  it('normalizes 404, invalid JSON, unsupported media type, oversized payload, validation errors, hook errors, and post-header errors', async () => {
    const app = await buildApp({
      env: createTestEnv({ NODE_ENV: 'production' }),
      postgresProbe: async () => ({ ok: true }),
      redisProbe: async () => ({ ok: true }),
    });
    apps.push(app);

    app.post(
      '/test-validation/:itemId',
      {
        bodyLimit: 64,
        schema: {
          params: {
            type: 'object',
            required: ['itemId'],
            properties: { itemId: { type: 'integer', minimum: 1 } },
          },
          querystring: {
            type: 'object',
            required: ['mode'],
            properties: { mode: { type: 'string', enum: ['fast', 'standard'] } },
          },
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

    app.get(
      '/test-hook-error',
      {
        preHandler: async () => {
          throw new Error('Hook secret failure');
        },
      },
      async () => ({ ok: true }),
    );

    app.get('/test-after-headers', async (_request, reply) => {
      reply.raw.writeHead(200, { 'content-type': 'application/json' });
      reply.raw.end(JSON.stringify({ ok: true }));
      throw new Error('Late error after headers sent');
    });

    const notFoundRes = await app.inject({ method: 'GET', url: '/does-not-exist' });
    expect(notFoundRes.statusCode).toBe(404);
    expect(notFoundRes.json().error.code).toBe('NOT_FOUND');

    const invalidJsonRes = await app.inject({
      method: 'POST',
      url: '/test-validation/1?mode=fast',
      headers: { 'content-type': 'application/json' },
      payload: '{"bad":',
    });
    expect(invalidJsonRes.statusCode).toBe(400);
    expect(invalidJsonRes.json().error.code).toBe('INVALID_JSON');

    const unsupportedTypeRes = await app.inject({
      method: 'POST',
      url: '/test-validation/1?mode=fast',
      headers: { 'content-type': 'application/xml' },
      payload: '<hello />',
    });
    expect(unsupportedTypeRes.statusCode).toBe(415);
    expect(unsupportedTypeRes.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const oversizedRes = await app.inject({
      method: 'POST',
      url: '/test-validation/1?mode=fast',
      headers: { 'content-type': 'application/json' },
      payload: { count: 1, pad: 'x'.repeat(200) },
    });
    expect(oversizedRes.statusCode).toBe(413);
    expect(oversizedRes.json().error.code).toBe('PAYLOAD_TOO_LARGE');

    const badParamsRes = await app.inject({
      method: 'POST',
      url: '/test-validation/not-a-number?mode=fast',
      payload: { count: 1 },
    });
    expect(badParamsRes.statusCode).toBe(400);
    expect(badParamsRes.json().error.code).toBe('VALIDATION_ERROR');

    const badQueryRes = await app.inject({
      method: 'POST',
      url: '/test-validation/1?mode=invalid',
      payload: { count: 1 },
    });
    expect(badQueryRes.statusCode).toBe(400);
    expect(badQueryRes.json().error.code).toBe('VALIDATION_ERROR');

    const badBodyRes = await app.inject({
      method: 'POST',
      url: '/test-validation/1?mode=fast',
      payload: { count: 0, sensitiveSecret: 'do-not-leak-in-error' },
    });
    expect(badBodyRes.statusCode).toBe(400);
    expect(badBodyRes.json().error.code).toBe('VALIDATION_ERROR');
    expect(badBodyRes.body).not.toContain('do-not-leak-in-error');

    const appErrRes = await app.inject({ method: 'GET', url: '/test-app-error' });
    expect(appErrRes.statusCode).toBe(409);
    expect(appErrRes.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const hookErrRes = await app.inject({ method: 'GET', url: '/test-hook-error' });
    expect(hookErrRes.statusCode).toBe(500);
    expect(hookErrRes.json().error.code).toBe('INTERNAL_ERROR');
    expect(hookErrRes.body).not.toContain('Hook secret failure');
    expect(hookErrRes.body).not.toContain('stack');

    const afterHeadersRes = await app.inject({ method: 'GET', url: '/test-after-headers' });
    expect(afterHeadersRes.statusCode).toBe(200);
    expect(afterHeadersRes.json()).toEqual({ ok: true });
  });
});
