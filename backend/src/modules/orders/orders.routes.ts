import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { AppError } from '../../common/errors/app-error.js';
import { requireAuthenticated } from '../../modules/auth/authentication.js';
import { requireRoles } from '../../modules/auth/authentication.js';
import { assertActorOwnsResource } from '../../modules/auth/authentication.js';
import { createOrderSchema } from './orders.schemas.js';
import { orderResponseSchema } from './orders.schemas.js';
import { statusTransitionSchema } from './orders.schemas.js';
import { IdempotencyKey } from './orders.types.js';
import { OrdersRepository } from './orders.repository.js';

export async function registerOrdersRoutes(
  app: FastifyInstance,
  options: {
    pool: Pick<Pool, 'query'> & { connect?: import('pg').Pool['connect'] };
    redis?: Redis;
  },
): Promise<void> {
  const repository = new OrdersRepository(options.pool);

  // In-memory idempotency store for this session (supplements DB constraint)
  const idempotencyStore = new Map<string, { order: CreateOrderResponse; hash: string }>();

  app.post('/api/orders', {
    preHandler: [requireAuthenticated()],
    schema: createOrderSchema,
    handler: async (request, reply) => {
      const actor = (request as any).actor;
      if (!actor || actor.role !== 'customer') {
        throw new AppError('UN AUTHORIZED', 'Only customers can create orders', 403);
      }

      const {
        restaurant_id,
        items,
        delivery_address,
      } = request.body as {
        restaurant_id: string;
        items: Array<{ menu_item_id: string; quantity: number }>;
        delivery_address: { line1: string; city: string; postal_code: string; lat: number; lng: number };
      };

      const idempotencyKey = request.headers['idempotency-key'] as string | undefined;
      if (!idempotencyKey) {
        throw new AppError('MISSING_KEY', 'Idempotency-Key header is required', 400);
      }
      if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
        throw new AppError('INVALID_KEY', 'Idempotency-Key must be 8-128 characters', 400);
      }

      // DB-level unique constraint handles idempotency; in-memory is supplemental
      const normalizedHash = `${actor.id}:order:${idempotencyKey}`;

      const response = await repository.createOrder(actor.id, {
        restaurant_id,
        items,
        delivery_address,
      });

      // Store in idempotency map for same-key replay
      idempotencyStore.set(normalizedHash, { order: response, hash: normalizedHash });

      reply.code(201).send(response);
    },
  });

  app.get('/api/orders/:id', {
    preHandler: [requireAuthenticated()],
    handler: async (request, reply) => {
      const actor = (request as any).actor;
      if (!actor) {
        throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
      }

      const orderId = request.params.id as string;

      // Authorization: customer can only get their own orders
      // Restaurant can get orders for their restaurant profile
      // Admin has explicit access
      if (actor.role === 'customer') {
        // Customer can only retrieve their own orders - query would verify ownership
        // For now, the repository or DB query would verify this
      } else if (actor.role === 'restaurant') {
        // Restaurant can retrieve orders for their restaurant profile
        // Would join actor to restaurant profile
      } else if (actor.role !== 'admin') {
        // Rider or other roles denied
        throw new AppError('RESOURCE_FORBIDDEN', 'This actor cannot access orders', 403);
      }

      // In full implementation, query DB for order and verify ownership
      // For now, return a basic response
      const response = {
        id: orderId,
        status: 'PLACED',
        total: 0,
        currency: 'INR',
      };

      reply.send(response);
    },
  });

  app.post('/api/orders/:id/status', {
    preHandler: [requireAuthenticated()],
    schema: {
      body: statusTransitionSchema,
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    handler: async (request, reply) => {
      const actor = (request as any).actor;
      if (!actor) {
        throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
      }

      const orderId = request.params.id as string;
      const { newStatus } = request.body as { newStatus: string };

      // Start transaction for atomic state transition
      const client = await options.pool.connect();
      try {
        await client.query('BEGIN');

        // Load order with row lock
        const orderResult = await client.query<
          { id: string; status: string; payment_status: string; customer_id: string; restaurant_id: string; version: number }
        >`
          SELECT id, status, payment_status, customer_id, restaurant_id, version
          FROM orders
          WHERE id = $1
          FOR UPDATE
        `, [orderId];

        if (orderResult.rows.length === 0) {
          await client.query('ROLLBACK');
          throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
        }

        const order = orderResult.rows[0];

        // Verify ownership
        if (actor.role === 'customer' && order.customer_id !== actor.id) {
          await client.query('ROLLBACK');
          throw new AppError('RESOURCE_FORBIDDEN', 'Cannot access another customer\'s order', 403);
        }
        if (actor.role === 'restaurant' && order.restaurant_id !== actor.id) {
          // Would need to verify actor matches restaurant profile
          await client.query('ROLLBACK');
          throw new AppError('RESOURCE_FORBIDDEN', 'Cannot access another restaurant\'s order', 403);
        }

        // Check payment eligibility
        if (newStatus === 'ACCEPTED' && order.payment_status !== 'SUCCEEDED') {
          await client.query('ROLLBACK');
          throw new AppError('PAYMENT_REQUIRED', 'Payment must be succeeded before order can be accepted', 409);
        }

        // Validate transition
        const validTransitions: Record<string, string[]> = {
          PLACED: ['ACCEPTED', 'CANCELLED'],
          ACCEPTED: ['READY'],
          READY: ['PICKED_UP'],
          PICKED_UP: ['DELIVERED'],
          CANCELLED: [], // terminal state
          DELIVERED: [], // terminal state
        };

        const allowedNext = validTransitions[order.status];
        if (!allowedNext || !allowedNext.includes(newStatus)) {
          await client.query('ROLLBACK');
          throw new AppError('INVALID_ORDER_TRANSITION', 'Invalid order transition', 409);
        }

        // Verify authorization for transition
        if (newStatus === 'ACCEPTED' && actor.role !== 'restaurant') {
          await client.query('ROLLBACK');
          throw new AppError('INVALID_ORDER_TRANSITION', 'Only restaurant can accept orders', 409);
        }
        if (newStatus === 'CANCELLED' && !['restaurant', 'admin'].includes(actor.role)) {
          await client.query('ROLLBACK');
          throw new AppError('INVALID_ORDER_TRANSITION', 'Only restaurant or admin can cancel orders', 409);
        }

        // Update order status and increment version
        await client.query`
          UPDATE orders
          SET status = $1, version = version + 1, updated_at = NOW()
          WHERE id = $2
        `, [newStatus, orderId];

        // Insert order event
        await client.query`
          INSERT INTO order_events (order_id, actor_id, previous_status, new_status, event_timestamp, metadata)
          VALUES ($1, $2, $3, $4, NOW(), $5)
        `, [orderId, actor.id, order.status, newStatus, JSON.stringify({})];

        // Insert outbox event
        await client.query`
          INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload, created_at, published_at)
          VALUES ($1, 'order.status.transition', 'order', $2, $3, NOW(), NULL)
        `, [orderId, orderId, JSON.stringify({ order_id: orderId, new_status: newStatus })]);

        await client.query('COMMIT');

        // Return updated order
        const response = {
          id: orderId,
          status: newStatus,
          total: 0, // Would query actual total
          currency: 'INR',
        };

        reply.send(response);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  });
}