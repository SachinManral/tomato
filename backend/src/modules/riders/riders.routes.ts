import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { requireAuthenticated } from '../auth/authentication.js';
import type { AuthenticatedActor } from '../auth/auth.types.js';
import { DispatchRepository } from '../dispatch/dispatch.repository.js';
import { RidersRepository } from './riders.repository.js';
import {
  riderLocationSchema,
  riderOfferAcceptSchema,
  riderParamsSchema,
} from './riders.schemas.js';
import type { RiderLocationInput } from './riders.types.js';

interface RiderParams {
  id: string;
}

interface RiderOfferAcceptParams {
  id: string;
  offerId: string;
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
    throw new AppError('FORBIDDEN_ROLE', 'Only riders or admins can access rider resources', 403);
  }

  if (actor.id !== riderActorId) {
    throw new AppError('RESOURCE_FORBIDDEN', 'A rider can only access their own resources', 403);
  }
}

export async function registerRiderRoutes(
  app: FastifyInstance,
  options: {
    pool: Pick<Pool, 'query' | 'connect'>;
    offlineAfterSeconds: number;
  },
): Promise<void> {
  const repository = new RidersRepository(options.pool);
  const dispatchRepository = new DispatchRepository(options.pool);
  const authenticated = requireAuthenticated(options.pool);

  app.post<UpdateRiderLocationRequest>('/api/riders/:id/location', {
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
  });

  app.get<{ Params: RiderParams }>('/api/riders/:id/offers', {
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
  });

  app.post<{ Params: RiderOfferAcceptParams }>('/api/riders/:id/offers/:offerId/accept', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    preHandler: [authenticated],
    schema: {
      ...riderOfferAcceptSchema,
      response: {
        200: {
          type: 'object',
          additionalProperties: false,
          required: ['assignment_id', 'order_id', 'rider_id', 'offer_id', 'assigned_at'],
          properties: {
            assignment_id: { type: 'string', format: 'uuid' },
            order_id: { type: 'string', format: 'uuid' },
            rider_id: { type: 'string', format: 'uuid' },
            offer_id: { type: 'string', format: 'uuid' },
            assigned_at: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    handler: async (request, reply) => {
      const actor = request.actor;
      if (!actor) {
        throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
      }

      if (actor.role !== 'rider') {
        throw new AppError('FORBIDDEN_ROLE', 'Only riders can accept delivery offers', 403);
      }

      // Verify offer ownership: the offer must belong to the authenticated rider.
      // This is the authoritative check; the rider-path-ID comparison below is
      // a secondary guard that must not break valid requests.
      const offerRow = await options.pool.query<{
        id: string;
        rider_actor_id: string;
      }>(
        'SELECT id, rider_actor_id FROM rider_offers WHERE id = $1 FOR UPDATE',
        [request.params.offerId],
      );
      const offer = offerRow.rows[0];
      if (!offer || offer.rider_actor_id !== actor.id) {
        throw new AppError('RESOURCE_FORBIDDEN', 'A rider can only accept their own offers', 403);
      }

      // Rider-path-ID secondary guard – must not reject a legitimate request.
      if (actor.id !== request.params.id) {
        throw new AppError('RESOURCE_FORBIDDEN', 'A rider can only accept their own offers', 403);
      }

      const assignment = await dispatchRepository.acceptOffer(
        request.params.id,
        request.params.offerId,
      );

      return reply.code(200).send({
        assignment_id: assignment.assignmentId,
        order_id: assignment.orderId,
        rider_id: assignment.riderId,
        offer_id: assignment.offerId,
        assigned_at: assignment.assignedAt.toISOString(),
      });
    },
  });
}
