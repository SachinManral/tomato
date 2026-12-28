import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  postal_code: string | null;
}

interface RestaurantSummaryRow {
  id: string;
  name: string;
  city: string;
}

interface MenuItemRow {
  id: string;
  name: string;
  description: string | null;
  price_minor: number;
  currency: string;
}

const RESTAURANT_LIST_SQL = [
  'SELECT id, name, city, postal_code',
  'FROM restaurants',
  'WHERE is_active = TRUE',
  'ORDER BY name ASC, id ASC',
  'LIMIT 200',
].join(' ');

const RESTAURANT_DETAILS_SQL = [
  'SELECT id, name, city',
  'FROM restaurants',
  'WHERE id = $1 AND is_active = TRUE',
].join(' ');

const AVAILABLE_MENU_SQL = [
  'SELECT id, name, description, price_minor, currency',
  'FROM menu_items',
  'WHERE restaurant_id = $1 AND is_available = TRUE',
  'ORDER BY name ASC, id ASC',
  'LIMIT 500',
].join(' ');

export async function registerCatalogRoutes(
  app: FastifyInstance,
  options: { pool: Pick<Pool, 'query'> },
): Promise<void> {
  app.get('/api/catalog/restaurants', async (_request, reply) => {
    const result = await options.pool.query<RestaurantRow>(RESTAURANT_LIST_SQL);
    const restaurants = result.rows.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      postal_code: restaurant.postal_code,
    }));

    return reply.send({ restaurants });
  });

  app.get<{ Params: { id: string } }>('/api/catalog/restaurants/:id/menu', {
    schema: {
      params: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', format: 'uuid' },
        },
      },
    },
    handler: async (request, reply) => {
      const restaurantResult = await options.pool.query<RestaurantSummaryRow>(
        RESTAURANT_DETAILS_SQL,
        [request.params.id],
      );
      const restaurant = restaurantResult.rows[0];

      if (!restaurant) {
        throw new AppError('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
      }

      const menuResult = await options.pool.query<MenuItemRow>(AVAILABLE_MENU_SQL, [
        restaurant.id,
      ]);
      const items = menuResult.rows.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        price: item.price_minor / 100,
        currency: item.currency.trim(),
      }));

      return reply.send({ restaurant, items });
    },
  });
}
