import { PassThrough } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '../../src/common/errors/app-error.js';
import { resolveRequestId } from '../../src/common/utils/request-id.js';
import {
  buildLoggerOptions,
  LOGGER_REDACT_PATHS,
  sanitizeUrlForLog,
} from '../../src/config/logger.js';

describe('AppError hierarchy', () => {
  it('constructs AppError and specialized subclasses with expected defaults', () => {
    const appErr = new AppError('CONFLICT', 'Already exists', 409, [{ field: 'id' }]);
    expect(appErr.code).toBe('CONFLICT');
    expect(appErr.statusCode).toBe(409);
    expect(appErr.details).toEqual([{ field: 'id' }]);

    const valErr = new ValidationError('Bad input', [{ path: '/body' }]);
    expect(valErr.code).toBe('VALIDATION_ERROR');
    expect(valErr.statusCode).toBe(400);

    const notFoundErr = new NotFoundError();
    expect(notFoundErr.code).toBe('NOT_FOUND');
    expect(notFoundErr.statusCode).toBe(404);

    const unavailableErr = new ServiceUnavailableError();
    expect(unavailableErr.code).toBe('SERVICE_UNAVAILABLE');
    expect(unavailableErr.statusCode).toBe(503);
  });
});

describe('resolveRequestId trust policy', () => {
  it('ignores external correlation IDs by default (untrusted boundary)', () => {
    const generated = resolveRequestId('client-supplied-id');
    expect(generated).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(generated).not.toBe('client-supplied-id');
  });

  it('accepts valid correlation IDs only when trustExternal is true', () => {
    expect(resolveRequestId('corr_12345-abc', { trustExternal: true })).toBe('corr_12345-abc');
  });

  it('rejects duplicate, malformed, CRLF, and oversized correlation IDs even when trusted', () => {
    expect(resolveRequestId(['id-1', 'id-2'], { trustExternal: true })).toMatch(
      /^req_[0-9a-f-]{36}$/,
    );
    expect(
      resolveRequestId('bad id with spaces\r\nX-Injected: 1', { trustExternal: true }),
    ).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(resolveRequestId('a'.repeat(65), { trustExternal: true })).toMatch(
      /^req_[0-9a-f-]{36}$/,
    );
    expect(resolveRequestId('', { trustExternal: true })).toMatch(/^req_[0-9a-f-]{36}$/);
  });
});

describe('runtime logger redaction', () => {
  it('redacts sensitive headers, credentials, nested secrets, and query parameters in serialized output', async () => {
    const chunks: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk.toString('utf8'));
    });

    const loggerOptions = buildLoggerOptions({ LOG_LEVEL: 'info', NODE_ENV: 'production' });
    const app = Fastify({
      logger: {
        ...loggerOptions,
        stream,
      },
    });

    app.get('/redact-test', async (request) => {
      request.log.info(
        {
          req: request,
          password: 'super-secret-password',
          accessToken: 'jwt-access-token-value',
          refreshToken: 'jwt-refresh-token-value',
          payload: {
            secret: 'nested-secret-value',
            api_key: 'nested-api-key-value',
          },
        },
        'Auth attempt',
      );
      return { ok: true };
    });

    await app.inject({
      method: 'GET',
      url: '/redact-test?token=query-token-secret&api_key=query-api-key&page=1',
      headers: {
        authorization: 'Bearer secret-bearer-token',
        cookie: 'session=secret-session-cookie',
        'set-cookie': 'session=secret-set-cookie',
        'x-signature': 't=123,v1=deadbeef',
        'x-api-key': 'secret-header-api-key',
      },
    });

    await app.close();

    const combined = chunks.join('');
    expect(LOGGER_REDACT_PATHS.length).toBeGreaterThan(0);
    expect(combined).toContain('[REDACTED]');
    expect(combined).not.toContain('secret-bearer-token');
    expect(combined).not.toContain('secret-session-cookie');
    expect(combined).not.toContain('secret-set-cookie');
    expect(combined).not.toContain('deadbeef');
    expect(combined).not.toContain('secret-header-api-key');
    expect(combined).not.toContain('super-secret-password');
    expect(combined).not.toContain('jwt-access-token-value');
    expect(combined).not.toContain('jwt-refresh-token-value');
    expect(combined).not.toContain('nested-secret-value');
    expect(combined).not.toContain('nested-api-key-value');
    expect(combined).not.toContain('query-token-secret');
    expect(combined).not.toContain('query-api-key');
    expect(combined).toContain('page=1');
  });

  it('sanitizes sensitive query parameters in URLs', () => {
    expect(sanitizeUrlForLog('/api/orders?token=abc&status=READY')).toBe(
      '/api/orders?token=%5BREDACTED%5D&status=READY',
    );
    expect(sanitizeUrlForLog('/health')).toBe('/health');
  });
});
