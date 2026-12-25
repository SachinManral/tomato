import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { Env } from './config/env.js';
import { buildLoggerOptions } from './config/logger.js';
import { registerErrorHandler } from './common/middleware/error-handler.js';
import { REQUEST_ID_HEADER, resolveRequestId } from './common/utils/request-id.js';
import { checkPostgresReadiness, type DependencyProbe } from './plugins/postgres.js';
import { checkRedisReadiness } from './plugins/redis.js';

export interface BuildAppOptions {
  env: Env;
  postgresPool?: Pick<Pool, 'query'>;
  redisClient?: Pick<Redis, 'status' | 'connect' | 'ping'>;
  postgresProbe?: DependencyProbe;
  redisProbe?: DependencyProbe;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { env } = options;

  const app = Fastify({
    logger: options.logger === false ? false : buildLoggerOptions(env),
    requestIdHeader: false,
    genReqId: (req) =>
      resolveRequestId(req.headers[REQUEST_ID_HEADER], {
        trustExternal: env.TRUST_REQUEST_ID_HEADER,
      }),
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(cors, { origin: env.FRONTEND_ORIGIN, credentials: true });
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: { iss: env.JWT_ISSUER, aud: env.JWT_AUDIENCE },
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Tomato Live API',
        version: '0.1.0',
        description: 'Order dispatch and live tracking API',
      },
      servers: [{ url: `http://localhost:${env.PORT}` }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  registerErrorHandler(app);

  const postgresProbe: DependencyProbe =
    options.postgresProbe ??
    (options.postgresPool
      ? () => checkPostgresReadiness(options.postgresPool!, env.HEALTH_CHECK_TIMEOUT_MS)
      : async () => ({ ok: false, error: 'PostgreSQL not configured' }));

  const redisProbe: DependencyProbe =
    options.redisProbe ??
    (options.redisClient
      ? () => checkRedisReadiness(options.redisClient!, env.HEALTH_CHECK_TIMEOUT_MS)
      : async () => ({ ok: false, error: 'Redis not configured' }));

  app.get('/health', async () => ({
    status: 'ok',
    service: 'tomato-live-api',
  }));

  app.get('/ready', async (_request, reply) => {
    const [pgResult, redisResult] = await Promise.all([postgresProbe(), redisProbe()]);
    const isReady = pgResult.ok && redisResult.ok;

    const payload = {
      status: isReady ? 'ready' : 'not_ready',
      dependencies: {
        postgres: pgResult.ok ? 'ok' : 'unavailable',
        redis: redisResult.ok ? 'ok' : 'unavailable',
      },
    };

    return reply.status(isReady ? 200 : 503).send(payload);
  });

  // Domain modules are registered here as they are implemented. Keep HTTP handlers thin.
  return app;
}
