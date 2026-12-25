import type { FastifyLoggerOptions } from 'fastify';
import type { PinoLoggerOptions } from 'fastify/types/logger.js';
import type { Env } from './env.js';

export const LOGGER_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.headers["x-signature"]',
  'req.headers["x-api-key"]',
  '*.password',
  '*.token',
  '*.secret',
];

export function buildLoggerOptions(
  env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>,
): FastifyLoggerOptions & PinoLoggerOptions {
  return {
    level: env.NODE_ENV === 'test' && env.LOG_LEVEL === 'info' ? 'silent' : env.LOG_LEVEL,
    base: {
      service: 'tomato-live-api',
      env: env.NODE_ENV,
    },
    redact: {
      paths: [...LOGGER_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  };
}
