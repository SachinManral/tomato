import { describe, expect, it } from 'vitest';
import {
  AppError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '../../src/common/errors/app-error.js';
import { resolveRequestId } from '../../src/common/utils/request-id.js';
import { buildLoggerOptions, LOGGER_REDACT_PATHS } from '../../src/config/logger.js';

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

describe('resolveRequestId', () => {
  it('preserves valid correlation IDs', () => {
    expect(resolveRequestId('corr_12345-abc')).toBe('corr_12345-abc');
  });

  it('replaces missing, malformed, or oversized correlation IDs', () => {
    expect(resolveRequestId(undefined)).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(resolveRequestId('bad id with spaces\n')).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(resolveRequestId('a'.repeat(65))).toMatch(/^req_[0-9a-f-]{36}$/);
  });
});

describe('logger redaction configuration', () => {
  it('redacts sensitive headers and secret fields', () => {
    const options = buildLoggerOptions({ LOG_LEVEL: 'info', NODE_ENV: 'production' });
    expect(options.level).toBe('info');
    expect(options.redact).toEqual({
      paths: [...LOGGER_REDACT_PATHS],
      censor: '[REDACTED]',
    });
    expect(LOGGER_REDACT_PATHS).toContain('req.headers.authorization');
    expect(LOGGER_REDACT_PATHS).toContain('req.headers.cookie');
    expect(LOGGER_REDACT_PATHS).toContain('req.headers["x-signature"]');
  });
});
