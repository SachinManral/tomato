import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { requireAuthenticated } from '../auth/authentication.js';
import type { AuthenticatedActor } from '../auth/auth.types.js';
import { withTransaction } from '../../plugins/postgres.js';
import { createOrderSchema, orderParamsSchema, statusTransitionSchema } from './orders.schemas.js';
import { OrdersRepository } from './orders.repository.js';
import type { OrderStatus, PaymentStatus } from './orders.types.js';

interface OrderRow {
  id: string;
  status: OrderStatus;
  total_minor: number;
  currency: string;
  customer_id: string;
  restaurant_id: string;
  restaurant_actor_id: string;
  payment_status: PaymentStatus;
  created_at: Date;
  delivery_address: Record<string, unknown>;
  version: number;
}

function orderResponse(order: OrderRow) {
  return {
    id: order.id,
    status: order.status,
    total: order.total_minor / 100,
    currency: order.currency.trim(),
    payment_status: order.payment_status,
    created_at: order.created_at,
    delivery_address: order.delivery_address,
  };
}

function requireOrderReadAccess(actor: AuthenticatedActor, order: OrderRow): void {
  if (actor.role === 'admin') return;
  if (actor.role === 'customer' && order.customer_id === actor.id) return;
  if (actor.role === 'restaurant' && order.restaurant_actor_id === actor.id) return;
  throw new AppError('RESOURCE_FORBIDDEN', 'This actor cannot access the order', 403);
}

function requireSameStatusNoopAccess(
  actor: AuthenticatedActor,
  order: OrderRow,
  nextStatus: OrderStatus,
): void {
  const restaurantOwner = actor.role === 'restaurant' && order.restaurant_actor_id === actor.id;
  const allowed =
    actor.role === 'admin' ||
    (actor.role === 'customer' && order.customer_id === actor.id && nextStatus === 'PLACED') ||
    (restaurantOwner && ['ACCEPTED', 'READY', 'CANCELLED'].includes(nextStatus));

  if (!allowed) {
    throw new AppError('RESOURCE_FORBIDDEN', 'This actor cannot perform the requested no-op', 403);
  }
}

function authorizeTransition(
  actor: AuthenticatedActor,
  order: OrderRow,
  nextStatus: OrderStatus,
): void {
  const restaurantOwner = actor.role === 'restaurant' && order.restaurant_actor_id === actor.id;
  const transition = order.status + '->' + nextStatus;

  switch (transition) {
    case 'PLACED->ACCEPTED':
      if (!restaurantOwner) {
        throw new AppError(
          'RESOURCE_FORBIDDEN',
          'Only the owning restaurant can accept this order',
          403,
        );
      }
      if (order.payment_status !== 'SUCCEEDED') {
        throw new AppError('PAYMENT_REQUIRED', 'Payment must succeed before acceptance', 409);
      }
      return;
    case 'ACCEPTED->READY':
      if (!restaurantOwner) {
        throw new AppError(
          'RESOURCE_FORBIDDEN',
          'Only the owning restaurant can mark this order ready',
          403,
        );
      }
      return;
    case 'READY->PICKED_UP':
    case 'PICKED_UP->DELIVERED':
      if (actor.role !== 'admin') {
        throw new AppError(
          'RESOURCE_FORBIDDEN',
          'Only an admin may perform this transition until rider assignment exists',
          403,
        );
      }
      return;
    case 'PLACED->CANCELLED':
      if (actor.role !== 'admin' && !restaurantOwner) {
        throw new AppError(
          'RESOURCE_FORBIDDEN',
          'Only the owning restaurant or an admin can cancel this order',
          403,
        );
      }
      if (order.payment_status !== 'PENDING') {
        throw new AppError(
          'CANCELLATION_NOT_ALLOWED',
          'An order can only be cancelled while payment is pending',
          409,
        );
      }
      return;
    default:
      throw new AppError(
        'INVALID_ORDER_TRANSITION',
        'The requested order status transition is not allowed',
        409,
      );
  }
}

export async function registerOrdersRoutes(
  app: FastifyInstance,
  options: { pool: Pick<Pool, 'query' | 'connect'> },
): Promise<void> {
  const repository = new OrdersRepository(options.pool);
  const authenticated = requireAuthenticated(options.pool);

  app.post('/api/orders', {
    preHandler: [authenticated],
    schema: createOrderSchema,
    handler: async (request, reply) => {
      const actor = request.actor;
      if (!actor || actor.role !== 'customer') {
        throw new AppError('FORBIDDEN_ROLE', 'Only customers can create orders', 403);
      }
      const key = request.headers['idempotency-key'];
      if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
        throw new AppError(
          'INVALID_IDEMPOTENCY_KEY',
          'Idempotency-Key must contain between 8 and 128 characters',
          400,
        );
      }
      const response = await repository.createOrder(
        actor.id,
        request.body as {
          restaurant_id: string;
          items: Array<{ menu_item_id: string; quantity: number }>;
          delivery_address: {
            line1: string;
            city: string;
            postal_code: string;
            lat: number;
            lng: number;
          };
        },
        key,
      );
      return reply.code(201).send(response);
    },
  });

  app.get('/api/orders/:id', {
    preHandler: [authenticated],
    schema: orderParamsSchema,
    handler: async (request, reply) => {
      const actor = request.actor;
      if (!actor) {
        throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
      }
      const params = request.params as { id: string };
      const result = await options.pool.query<OrderRow>(
        'SELECT o.id, o.status, o.total_minor, o.currency, o.customer_id, o.restaurant_id, r.actor_id AS restaurant_actor_id, o.payment_status, o.created_at, o.delivery_address, o.version FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1',
        [params.id],
      );
      const order = result.rows[0];
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      }
      requireOrderReadAccess(actor, order);
      return reply.send(orderResponse(order));
    },
  });

  app.post('/api/orders/:id/status', {
    preHandler: [authenticated],
    schema: { ...orderParamsSchema, ...statusTransitionSchema },
    handler: async (request, reply) => {
      const actor = request.actor;
      if (!actor) {
        throw new AppError('AUTHENTICATION_REQUIRED', 'Authentication required', 401);
      }
      const params = request.params as { id: string };
      const body = request.body as { newStatus: OrderStatus };

      const updated = await withTransaction(options.pool, async (client) => {
        const result = await client.query<OrderRow>(
          'SELECT o.id, o.status, o.total_minor, o.currency, o.customer_id, o.restaurant_id, r.actor_id AS restaurant_actor_id, o.payment_status, o.created_at, o.delivery_address, o.version FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1 FOR UPDATE OF o',
          [params.id],
        );
        const order = result.rows[0];
        if (!order) {
          throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
        }

        if (body.newStatus === order.status) {
          requireSameStatusNoopAccess(actor, order, body.newStatus);
          return orderResponse(order);
        }
        authorizeTransition(actor, order, body.newStatus);

        const changed = await client.query<OrderRow>(
          'UPDATE orders SET status = $1, version = version + 1, updated_at = NOW() WHERE id = $2 RETURNING id, status, total_minor, currency, customer_id, restaurant_id, payment_status, created_at, delivery_address, version',
          [body.newStatus, order.id],
        );
        const updatedOrder = changed.rows[0];
        if (!updatedOrder) {
          throw new AppError('ORDER_UPDATE_FAILED', 'Order status could not be updated', 500);
        }

        await client.query(
          'INSERT INTO order_events (order_id, actor_id, previous_status, new_status, metadata) VALUES ($1, $2, $3, $4, $5::jsonb)',
          [
            order.id,
            actor.id,
            order.status,
            body.newStatus,
            JSON.stringify({ version: updatedOrder.version }),
          ],
        );
        await client.query(
          'INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload) VALUES ($1, $2, $3, $1, $4::jsonb)',
          [
            order.id,
            'order.status.transition',
            'order',
            JSON.stringify({
              order_id: order.id,
              previous_status: order.status,
              new_status: body.newStatus,
              version: updatedOrder.version,
            }),
          ],
        );
        return orderResponse({
          ...updatedOrder,
          restaurant_actor_id: order.restaurant_actor_id,
        });
      });

      return reply.code(200).send(updated);
    },
  });
}
