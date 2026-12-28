import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  postal_code: string | null;
}

interface MenuItemRow {
  id: string;
  name: string;
  description: string | null;
  price_minor: number;
  currency: string;
}

const restaurantParamsSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: {
      id: { type: 'string', format: 'uuid' },
    },
  },
} as const;

const restaurantListResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['restaurants'],
  properties: {
    restaurants: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'city'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          city: { type: 'string' },
          postal_code: { type: ['string', 'null'] },
        },
      },
    },
  },
} as const;

const restaurantMenuResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['restaurant', 'items'],
  properties: {
    restaurant: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'name', 'city'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string' },
        city: { type: 'string' },
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'price', 'currency'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          price: { type: 'number', minimum: 0 },
          currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        },
      },
    },
  },
} as const;

export async function registerCatalogRoutes(
  app: FastifyInstance,
  options: { pool: Pick<Pool, 'query'> },
): Promise<void> {
  app.get('/api/catalog/restaurants', {
    schema: {
      response: {
        200: restaurantListResponseSchema,
      },
    },
    handler: async (_request, reply) => {
      const result = await options.pool.query<RestaurantRow>(
        'SELECT id, name, city, postal_code FROM restaurants WHERE is_active = TRUE ORDER BY name ASC, id ASC LIMIT 200',
      );

      return reply.send({
        restaurants: result.rows.map((restaurant) => ({
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          postal_code: restaurant.postal_code,
        })),
      });
    },
  });

  app.get('/api/catalog/restaurants/:id/menu', {
    schema: {
      ...restaurantParamsSchema,
      response: {
        200: restaurantMenuResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const params = request.params as { id: string };
      const restaurantResult = await options.pool.query<{
        id: string;
        name: string;
        city: string;
      }>(
        'SELECT id, name, city FROM restaurants WHERE id = $1 AND is_active = TRUE',
        [params.id],
      );
      const restaurant = restaurantResult.rows[0];

      if (!restaurant) {
        throw new AppError('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
      }

      const menuResult = await options.pool.query<MenuItemRow>(
        'SELECT id, name, description, price_minor, currency FROM menu_items WHERE restaurant_id = $1 AND is_available = TRUE ORDER BY name ASC, id ASC LIMIT 500',
        [restaurant.id],
      );

      return reply.send({
        restaurant,
        items: menuResult.rows.map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description,
          price: item.price_minor / 100,
          currency: item.currency.trim(),
        })),
      });
    },
  });
}
