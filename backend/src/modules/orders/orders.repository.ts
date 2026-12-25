import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { withTransaction } from '../../plugins/postgres.js';
import type { CreateOrderInput, CreateOrderResponse } from './orders.types.js';

const MAX_PG_INTEGER = 2_147_483_647;
const ORDER_CREATE_OPERATION = 'create_order';

interface MenuItemRow {
  id: string;
  restaurant_id: string;
  name: string;
  is_available: boolean;
  price_minor: number;
  currency: string;
}

interface StoredIdempotencyRow {
  request_hash: string;
  response_status: number;
  response_json: CreateOrderResponse;
}

function normalizeInput(input: CreateOrderInput): CreateOrderInput {
  const quantities = new Map<string, number>();

  for (const item of input.items) {
    const total = (quantities.get(item.menu_item_id) ?? 0) + item.quantity;
    if (!Number.isSafeInteger(total) || total < 1 || total > 100) {
      throw new AppError(
        'INVALID_QUANTITY',
        'Each menu item quantity must be between 1 and 100',
        400,
      );
    }
    quantities.set(item.menu_item_id, total);
  }

  const items = [...quantities.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([menu_item_id, quantity]) => ({ menu_item_id, quantity }));

  return {
    restaurant_id: input.restaurant_id,
    items,
    delivery_address: {
      line1: input.delivery_address.line1.trim(),
      city: input.delivery_address.city.trim(),
      postal_code: input.delivery_address.postal_code.trim(),
      lat: input.delivery_address.lat,
      lng: input.delivery_address.lng,
    },
  };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }

  const record = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(record)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key]))
      .join(',') +
    '}'
  );
}

export class OrdersRepository {
  constructor(private readonly pool: Pick<Pool, 'connect'>) {}

  async createOrder(
    actorId: string,
    input: CreateOrderInput,
    idempotencyKey: string,
  ): Promise<CreateOrderResponse> {
    const normalized = normalizeInput(input);
    const requestHash = createHash('sha256')
      .update(canonicalJson(normalized), 'utf8')
      .digest('hex');

    return withTransaction(this.pool, async (client) => {
      const reserved = await client.query<{ id: string }>(
        'INSERT INTO idempotency_keys (actor_id, operation, idempotency_key, request_hash, response_status, response_json, associated_order_id) VALUES ($1, $2, $3, $4, 0, $5::jsonb, NULL) ON CONFLICT (actor_id, operation, idempotency_key) DO NOTHING RETURNING id',
        [actorId, ORDER_CREATE_OPERATION, idempotencyKey, requestHash, '{}'],
      );

      if (reserved.rows.length === 0) {
        const existingResult = await client.query<StoredIdempotencyRow>(
          'SELECT request_hash, response_status, response_json FROM idempotency_keys WHERE actor_id = $1 AND operation = $2 AND idempotency_key = $3 FOR UPDATE',
          [actorId, ORDER_CREATE_OPERATION, idempotencyKey],
        );
        const existing = existingResult.rows[0];

        if (!existing) {
          throw new AppError(
            'IDEMPOTENCY_STATE_UNAVAILABLE',
            'The idempotency record could not be loaded',
            503,
          );
        }
        if (existing.request_hash.trim() !== requestHash) {
          throw new AppError(
            'IDEMPOTENCY_KEY_REUSED',
            'This idempotency key was used with a different request',
            409,
          );
        }
        if (existing.response_status !== 201 || !existing.response_json?.id) {
          throw new AppError(
            'IDEMPOTENCY_STATE_INCOMPLETE',
            'The original request did not complete successfully',
            503,
          );
        }

        return existing.response_json;
      }

      const restaurantResult = await client.query<{ id: string; is_active: boolean }>(
        'SELECT id, is_active FROM restaurants WHERE id = $1 FOR SHARE',
        [normalized.restaurant_id],
      );
      const restaurant = restaurantResult.rows[0];

      if (!restaurant) {
        throw new AppError('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
      }
      if (!restaurant.is_active) {
        throw new AppError('RESTAURANT_INACTIVE', 'Restaurant is not accepting orders', 409);
      }

      const ids = normalized.items.map((item) => item.menu_item_id);
      const menuResult = await client.query<MenuItemRow>(
        'SELECT id, restaurant_id, name, is_available, price_minor, currency FROM menu_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE',
        [ids],
      );
      const menuItems = new Map(menuResult.rows.map((item) => [item.id, item]));

      for (const requested of normalized.items) {
        const item = menuItems.get(requested.menu_item_id);

        if (!item) {
          throw new AppError('MENU_ITEM_NOT_FOUND', 'One or more menu items do not exist', 404);
        }
        if (item.restaurant_id !== normalized.restaurant_id) {
          throw new AppError(
            'MENU_ITEM_WRONG_RESTAURANT',
            'Every menu item must belong to the selected restaurant',
            409,
          );
        }
        if (!item.is_available) {
          throw new AppError(
            'MENU_ITEM_UNAVAILABLE',
            'One or more menu items are unavailable',
            409,
          );
        }
      }

      const currencies = new Set(menuResult.rows.map((item) => item.currency.trim()));
      if (currencies.size !== 1) {
        throw new AppError('MIXED_CURRENCY', 'All order items must use the same currency', 409);
      }
      const currency = [...currencies][0]!;
      let totalMinor = 0;
      const snapshots: Array<{
        id: string;
        quantity: number;
        name: string;
        unitPrice: number;
        lineTotal: number;
      }> = [];

      for (const requested of normalized.items) {
        const item = menuItems.get(requested.menu_item_id)!;
        const lineTotal = item.price_minor * requested.quantity;

        if (
          !Number.isSafeInteger(item.price_minor) ||
          item.price_minor < 0 ||
          !Number.isSafeInteger(lineTotal) ||
          lineTotal > MAX_PG_INTEGER ||
          totalMinor > MAX_PG_INTEGER - lineTotal
        ) {
          throw new AppError(
            'ORDER_TOTAL_OVERFLOW',
            'Order total exceeds the supported monetary range',
            400,
          );
        }

        totalMinor += lineTotal;
        snapshots.push({
          id: requested.menu_item_id,
          quantity: requested.quantity,
          name: item.name,
          unitPrice: item.price_minor,
          lineTotal,
        });
      }

      const inserted = await client.query<{
        id: string;
        total_minor: number;
        currency: string;
      }>(
        'INSERT INTO orders (customer_id, restaurant_id, status, payment_status, total_minor, currency, delivery_latitude, delivery_longitude, delivery_address, version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 1) RETURNING id, total_minor, currency',
        [
          actorId,
          normalized.restaurant_id,
          'PLACED',
          'PENDING',
          totalMinor,
          currency,
          normalized.delivery_address.lat,
          normalized.delivery_address.lng,
          JSON.stringify(normalized.delivery_address),
        ],
      );
      const order = inserted.rows[0];

      if (!order) {
        throw new AppError('ORDER_CREATE_FAILED', 'Order could not be created', 500);
      }

      for (const item of snapshots) {
        await client.query(
          'INSERT INTO order_items (order_id, menu_item_id, quantity, name_snapshot, unit_price_minor, line_total_minor) VALUES ($1, $2, $3, $4, $5, $6)',
          [order.id, item.id, item.quantity, item.name, item.unitPrice, item.lineTotal],
        );
      }

      const response: CreateOrderResponse = {
        id: order.id,
        status: 'PLACED',
        total: order.total_minor / 100,
        currency: order.currency.trim(),
      };

      await client.query(
        'INSERT INTO order_events (order_id, actor_id, previous_status, new_status, metadata) VALUES ($1, $2, NULL, $3, $4::jsonb)',
        [order.id, actorId, 'PLACED', JSON.stringify({ source: 'order_creation' })],
      );
      await client.query(
        'INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload) VALUES ($1, $2, $3, $1, $4::jsonb)',
        [order.id, 'order.created', 'order', JSON.stringify({ order_id: order.id, ...response })],
      );
      await client.query(
        'UPDATE idempotency_keys SET response_status = $1, response_json = $2::jsonb, associated_order_id = $3 WHERE actor_id = $4 AND operation = $5 AND idempotency_key = $6',
        [201, JSON.stringify(response), order.id, actorId, ORDER_CREATE_OPERATION, idempotencyKey],
      );

      return response;
    });
  }
}
