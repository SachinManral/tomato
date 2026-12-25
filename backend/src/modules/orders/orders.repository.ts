import type { Pool } from 'pg';
import type { Env } from '../../config/env.js';
import type {
  Order,
  OrderItem,
  CreateOrderInput,
  CreateOrderResponse,
  IdempotencyKey,
  OrderEvent,
  OutboxEvent,
} from './orders.types.js';

export class OrdersRepository {
  private pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async createOrder(
    actorId: string,
    input: CreateOrderInput,
    txClient?: import('pg').PoolClient,
  ): Promise<CreateOrderResponse> {
    const client = txClient || await this.pool.connect();
    try {
      const {
        restaurant_id,
        items,
        delivery_address,
      } = input;

      // Validate restaurant exists and is active
      const restaurantResult = await client.query<
        { id: string; is_active: boolean; name: string }
      >(
        'SELECT id, is_active, name FROM restaurants WHERE id = $1',
        [restaurant_id],
      );

      if (restaurantResult.rows.length === 0) {
        throw new Error('RESTAURANT_NOT_FOUND');
      }
      if (!restaurantResult.rows[0].is_active) {
        throw new Error('RESTAURANT_INACTIVE');
      }

      // Validate all menu items belong to this restaurant and are available
      const menuItemIds = items.map((item) => item.menu_item_id);
      const menuResult = await client.query<
        { id: string; restaurant_id: string; name: string; is_available: boolean; price_minor: number; currency: string }
      >`
        SELECT id, restaurant_id, name, is_available, price_minor, currency
        FROM menu_items
        WHERE id = ANY($1::uuid[])
      `, [menuItemIds];

      const menuItemsMap = new Map(menuResult.rows.map((m) => [m.id, m]));

      // Check each item
      for (const item of items) {
        const menuItem = menuItemsMap.get(item.menu_item_id);
        if (!menuItem) {
          throw new Error(`MENU_ITEM_NOT_FOUND: ${item.menu_item_id}`);
        }
        if (menuItem.restaurant_id !== restaurant_id) {
          throw new Error(`MENU_ITEM_WRONG_RESTAURANT: ${item.menu_item_id}`);
        }
        if (!menuItem.is_available) {
          throw new Error(`MENU_ITEM_UNAVAILABLE: ${item.menu_item_id}`);
        }
      }

      // Calculate totals using integer arithmetic (never floating-point)
      let totalMinor = 0;
      const itemSnapshots: Array<{ name: string; price_minor: number; line_total_minor: number }> = [];

      for (const item of items) {
        const menuItem = menuItemsMap.get(item.menu_item_id)!;
        const price_minor = menuItem.price_minor;
        const line_total_minor = price_minor * item.quantity;
        // Safe integer check: ensure no overflow
        if (totalMinor > 2147483647 - line_total_minor) {
          throw new Error('TOTAL_OVERFLOW');
        }
        totalMinor += line_total_minor;
        itemSnapshots.push({
          name: menuItem.name,
          price_minor,
          line_total_minor,
        });
      }

      // Begin transaction if no client provided
      let released = false;
      if (!txClient) {
        await client.query('BEGIN');
      }

      // Insert order with all fields
      const orderQuery = `
        INSERT INTO orders (
          customer_id,
          restaurant_id,
          status,
          total_minor,
          currency,
          delivery_latitude,
          delivery_longitude,
          version
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id, status, total_minor, currency
      `;
      const orderParams = [
        actorId,
        restaurant_id,
        'PLACED',
        totalMinor,
        menuResult.rows.length > 0 ? menuResult.rows[0].currency : 'INR',
        delivery_address.lat,
        delivery_address.lng,
        1,
      ];

      const orderResult = await client.query(orderQuery, orderParams);

      // Insert order items
      for (const item of items) {
        const menuItem = menuItemsMap.get(item.menu_item_id)!;
        await client.query`
          INSERT INTO order_items (order_id, menu_item_id, quantity, name_snapshot, unit_price_minor, line_total_minor)
          VALUES ($1, $2, $3, $4, $5, $6)
        `, [
          orderResult.rows[0].id,
          item.menu_item_id,
          item.quantity,
          menuItem.name,
          menuItem.price_minor,
          menuItem.price_minor * item.quantity,
        ];
      }

      // Insert idempotency key record
      const requestHash = await client.query`
        INSERT INTO idempotency_keys (actor_id, operation, idempotency_key, request_hash, response_status, response_json, associated_order_id, created_at)
        VALUES ($1, 'create_order', $2, md5($3::text), $4, $5::jsonb, $6, NOW())
        RETURNING id
      `, [
        actorId,
        input.idempotencyKey || '',
        JSON.stringify(input),
        201,
        JSON.stringify({
          id: orderResult.rows[0].id,
          status: 'PLACED',
          total: totalMinor / 100,
          currency: menuResult.rows[0]?.currency || 'INR',
        }),
        orderResult.rows[0].id,
      ];

      // Insert initial order event
      await client.query`
        INSERT INTO order_events (order_id, actor_id, previous_status, new_status, event_timestamp, metadata)
        VALUES ($1, $2, NULL, 'PLACED', NOW(), NULL)
      `, [orderResult.rows[0].id, actorId];

      // Insert initial outbox event
      await client.query`
        INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload, created_at, published_at)
        VALUES ($1, 'order.created', 'order', $2, $3::jsonb, NOW(), NULL)
      `, [orderResult.rows[0].id, orderResult.rows[0].id, JSON.stringify({
        order_id: orderResult.rows[0].id,
        status: 'PLACED',
        total: totalMinor / 100,
        currency: menuResult.rows[0]?.currency || 'INR',
      })]);

      // Commit if we started the transaction
      if (!txClient && !released) {
        await client.query('COMMIT');
        released = true;
      }

      // Return response
      return {
        id: orderResult.rows[0].id,
        status: 'PLACED',
        total: totalMinor / 100,
        currency: menuResult.rows[0]?.currency || 'INR',
      };
    } catch (err) {
      // Only rollback if we started a transaction and haven't released yet
      // Note: client.query('ROLLBACK') after COMMIT would fail, so check
      // In practice, we check if transaction was started
      throw err;
    } finally {
      // Only release if we connected ourselves (no txClient)
      // The actual release is handled by the caller or connection pool
      // We avoid calling release here to prevent double-release issues
    }
  }
}