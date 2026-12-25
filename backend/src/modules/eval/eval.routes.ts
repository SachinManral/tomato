import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';
import { EVAL_LIMITS, provisionEvaluatorActors, type EvalActorsInput } from './eval.service.js';

const evalActorsRequestSchema = {
  type: 'object',
  additionalProperties: false,
  ajv: { options: { removeAdditional: 'never' } },
  required: ['riders', 'restaurants', 'customers', 'near', 'rider_capacity'],
  properties: {
    riders: { type: 'integer', minimum: 0, maximum: EVAL_LIMITS.riders },
    restaurants: { type: 'integer', minimum: 0, maximum: EVAL_LIMITS.restaurants },
    customers: { type: 'integer', minimum: 0, maximum: EVAL_LIMITS.customers },
    near: {
      type: 'object',
      additionalProperties: false,
      ajv: { options: { removeAdditional: 'never' } },
      required: ['lat', 'lng'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
      },
    },
    rider_capacity: { type: 'integer', minimum: 1, maximum: EVAL_LIMITS.riderCapacity },
  },
} as const;

const evalActorsResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['riders', 'restaurants', 'customers'],
  properties: {
    riders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'token', 'capacity'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          token: { type: 'string' },
          capacity: { type: 'integer' },
        },
      },
    },
    restaurants: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'token'],
        properties: { id: { type: 'string', format: 'uuid' }, token: { type: 'string' } },
      },
    },
    customers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'token'],
        properties: { id: { type: 'string', format: 'uuid' }, token: { type: 'string' } },
      },
    },
  },
} as const;

export async function registerEvalActorRoutes(
  app: FastifyInstance,
  options: {
    env: Env;
    postgresPool: Pick<Pool, 'connect'>;
    rateLimitRedis: Redis;
  },
): Promise<void> {
  const allowlistedIps = options.env.EVAL_ALLOWED_IPS.split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);
  await app.register(rateLimit, {
    global: false,
    redis: options.rateLimitRedis,
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: (request, context) => ({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many evaluator provisioning requests',
        request_id: request.id,
        details: [],
      },
      statusCode: context.statusCode,
    }),
  });

  app.post<{ Body: EvalActorsInput }>(
    '/api/eval/actors',
    {
      bodyLimit: 8192,
      schema: {
        body: evalActorsRequestSchema,
        response: { 201: evalActorsResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      preHandler: async (request) => {
        if (allowlistedIps.length > 0 && !allowlistedIps.includes(request.ip)) {
          throw new AppError(
            'EVALUATOR_IP_FORBIDDEN',
            'This network cannot use evaluator provisioning',
            403,
          );
        }
        const total = request.body.riders + request.body.restaurants + request.body.customers;
        if (total > EVAL_LIMITS.total) {
          throw new AppError(
            'VALIDATION_ERROR',
            'The total evaluator actor limit was exceeded',
            400,
          );
        }
      },
    },
    async (request, reply) => {
      const result = await provisionEvaluatorActors(
        app,
        options.env,
        options.postgresPool,
        request.body,
      );
      return reply.status(201).send(result);
    },
  );
}
