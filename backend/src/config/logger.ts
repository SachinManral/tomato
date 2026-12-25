import type { FastifyLoggerOptions, FastifyRequest } from 'fastify';
import type { PinoLoggerOptions } from 'fastify/types/logger.js';
import type { Env } from './env.js';

export const LOGGER_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
  'req.headers["x-signature"]',
  'req.headers["x-api-key"]',
  'password',
  '*.password',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
  'access_token',
  '*.access_token',
  'refreshToken',
  '*.refreshToken',
  'refresh_token',
  '*.refresh_token',
  'secret',
  '*.secret',
  'clientSecret',
  '*.clientSecret',
  'client_secret',
  '*.client_secret',
  'apiKey',
  '*.apiKey',
  'api_key',
  '*.api_key',
];

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'api_key',
  'apikey',
  'secret',
  'password',
  'signature',
]);

export function sanitizeUrlForLog(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return rawUrl;
  }
  const path = rawUrl.slice(0, queryIndex);
  const query = rawUrl.slice(queryIndex + 1);
  const params = new URLSearchParams(query);
  let modified = false;

  for (const key of params.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      params.set(key, '[REDACTED]');
      modified = true;
    }
  }

  return modified ? `${path}?${params.toString()}` : rawUrl;
}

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
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: sanitizeUrlForLog(request.url),
          host: request.host,
          remoteAddress: request.ip,
        };
      },
    },
  };
}
