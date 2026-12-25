import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { requireAuthenticated } from '../auth/authentication.js';
import type { AuthenticatedActor } from '../auth/auth.types.js';
import { RidersRepository } from './riders.repository.js';
import { riderLocationSchema, riderParamsSchema } from './riders.schemas.js';
import type { RiderLocationInput } from './riders.types.js';

interface RiderParams {
  id: string;
}

interface UpdateRiderLocationRequest {
  Params: RiderParams;
  Body: RiderLocationInput;
}

function authorizeRider(actor: AuthenticatedActor, riderActorId: string): void {
  if (actor.role === 'admin') {
    return;
  }

  if (actor.role !== 'rider') {
    throw new AppError(
      'FORBIDDEN_ROLE',
      'Only riders or admins can access rider resources',
      403,
    );
  }

  if (actor.id !== riderActorId) {
    throw new AppError(
      'RESOURCE_FORBIDDEN',
      'A rider can only access their own resources',
      403,
    );
  }
}

export async function registerRiderRoutes(
  app: FastifyInstance,
  options: {
    pool: Pick<Pool, 'query'>;
    offlineAfterSeconds: number;
  },
): Promise<void> {
  const repository = new RidersRepository(options.pool);
  const authenticated = requireAuthenticated(options.pool);

  app.post<UpdateRiderLocationRequest>(
    '/api/riders/:id/location',
    {
      bodyLimit: 1024,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      preHandler: [authenticated],
      schema: {
        ...riderLocationSchema,
        response: {
          202: {
            type: 'object',
            additionalProperties: false,
            required: ['accepted', 'location_recorded_at', 'last_seen_at'],
            properties: {
              accepted: { type: 'boolean', const: true },
              location_recorded_at: { type: 'string', format: 'date-time' },
              last_seen_at: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
      handler: async (request, reply) => {
        const actor = request.actor;
        if (!actor) {
          throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
        }

        authorizeRider(actor, request.params.id);
        const result = await repository.updateLocation(
          request.params.id,
          request.body,
          options.offlineAfterSeconds,
        );

        return reply.code(202).send({
          accepted: true,
          location_recorded_at: result.locationRecordedAt.toISOString(),
          last_seen_at: result.lastSeenAt.toISOString(),
        });
      },
    },
  );

  app.get<{ Params: RiderParams }>(
    '/api/riders/:id/offers',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      preHandler: [authenticated],
      schema: {
        ...riderParamsSchema,
        response: {
          200: {
            type: 'object',
            additionalProperties: false,
            required: ['offers'],
            properties: {
              offers: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['offer_id', 'order_id'],
                  properties: {
                    offer_id: { type: 'string', format: 'uuid' },
                    order_id: { type: 'string', format: 'uuid' },
                  },
                },
              },
            },
          },
        },
      },
      handler: async (request, reply) => {
        const actor = request.actor;
        if (!actor) {
          throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
        }

        authorizeRider(actor, request.params.id);
        const offers = await repository.listPendingOffers(request.params.id);
        return reply.send({ offers });
      },
    },
  );
}
