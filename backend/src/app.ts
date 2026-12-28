import { createHash } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import jwt from '@fastify/jwt';
import type { Redis } from 'ioredis';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { Pool } from 'pg';
import type { Env } from './config/env.js';
import { buildLoggerOptions } from './config/logger.js';
import { registerErrorHandler } from './common/middleware/error-handler.js';
import { REQUEST_ID_HEADER, resolveRequestId } from './common/utils/request-id.js';
import { checkPostgresReadiness, type DependencyProbe } from './plugins/postgres.js';
import { checkRedisReadiness } from './plugins/redis.js';
import { registerEvalActorRoutes } from './modules/eval/eval.routes.js';
import { registerOrdersRoutes } from './modules/orders/orders.routes.js';
import { registerCatalogRoutes } from './modules/catalog/catalog.routes.js';
import { registerPaymentRoutes } from './modules/payments/payments.routes.js';
import { registerRiderRoutes } from './modules/riders/riders.routes.js';

export interface BuildAppOptions {
  env: Env;
  postgresPool?: Pick<Pool, 'query'> & Partial<Pick<Pool, 'connect'>>;
  redisClient?: Pick<Redis, 'status' | 'connect' | 'ping'>;
  rateLimitRedis?: Redis;
  postgresProbe?: DependencyProbe;
  redisProbe?: DependencyProbe;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { env } = options;

  if (env.EVAL_ENABLED && (!options.postgresPool?.connect || !options.rateLimitRedis)) {
    throw new Error(
      'Evaluator provisioning requires PostgreSQL transactions and Redis rate limits',
    );
  }

  const app = Fastify({
    logger: options.logger === false ? false : buildLoggerOptions(env),
    requestIdHeader: false,
    genReqId: (req) =>
      resolveRequestId(req.headers[REQUEST_ID_HEADER], {
        trustExternal: env.TRUST_REQUEST_ID_HEADER,
      }),
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(cors, { origin: env.FRONTEND_ORIGIN, credentials: true });
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: { iss: env.JWT_ISSUER, aud: env.JWT_AUDIENCE, algorithm: 'HS256' },
    verify: {
      allowedIss: env.JWT_ISSUER,
      allowedAud: env.JWT_AUDIENCE,
      algorithms: ['HS256'],
    },
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Tomato Live API',
        version: '0.1.0',
        description: 'Order dispatch and live tracking API',
      },
      servers: [{ url: 'http://localhost:' + env.PORT }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  registerErrorHandler(app);

  if (options.rateLimitRedis) {
    await app.register(rateLimit, {
      global: false,
      redis: options.rateLimitRedis,
      keyGenerator: (request) => {
        const authorization = request.headers.authorization;
        if (!authorization) return request.ip;
        return createHash('sha256').update(authorization, 'utf8').digest('hex');
      },
      errorResponseBuilder: (request, context) => ({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          request_id: request.id,
          details: [],
        },
        statusCode: context.statusCode,
      }),
    });
  }

  const postgresProbe: DependencyProbe =
    options.postgresProbe ??
    (options.postgresPool
      ? () => checkPostgresReadiness(options.postgresPool!, env.HEALTH_CHECK_TIMEOUT_MS)
      : async () => ({ ok: false, error: 'PostgreSQL not configured' }));

  const redisProbe: DependencyProbe =
    options.redisProbe ??
    (options.redisClient
      ? () => checkRedisReadiness(options.redisClient!, env.HEALTH_CHECK_TIMEOUT_MS)
      : async () => ({ ok: false, error: 'Redis unavailable' }));

  app.get('/health', async () => ({ status: 'ok', service: 'tomato-live-api' }));
  app.get('/ready', async (_request, reply) => {
    const [pgResult, redisResult] = await Promise.all([postgresProbe(), redisProbe()]);
    const ready = pgResult.ok && redisResult.ok;
    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not_ready',
      dependencies: {
        postgres: pgResult.ok ? 'ok' : 'unavailable',
        redis: redisResult.ok ? 'ok' : 'unavailable',
      },
    });
  });

  if (env.EVAL_ENABLED && options.postgresPool?.connect && options.rateLimitRedis) {
    await registerEvalActorRoutes(app, {
      env,
      postgresPool: options.postgresPool as Pick<Pool, 'connect'>,
      rateLimitRedis: options.rateLimitRedis,
    });
  }

  if (options.postgresPool?.connect) {
    await registerCatalogRoutes(app, {
      pool: options.postgresPool as Pick<Pool, 'query'>,
    });
    await registerOrdersRoutes(app, {
      pool: options.postgresPool as Pick<Pool, 'query' | 'connect'>,
    });
    await registerRiderRoutes(app, {
      pool: options.postgresPool as Pick<Pool, 'query' | 'connect'>,
      offlineAfterSeconds: env.RIDER_OFFLINE_AFTER_SECONDS,
    });

    await app.register(async function paymentWebhookPlugin(paymentApp) {
      await registerPaymentRoutes(paymentApp, {
        pool: options.postgresPool as Pick<Pool, 'connect'>,
        env,
      });
    });
  }

  return app;
}
