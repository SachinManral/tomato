import { ORDER_STATUSES } from './orders.types.js';

export const createOrderSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['restaurant_id', 'items', 'delivery_address'],
    properties: {
      restaurant_id: { type: 'string', format: 'uuid' },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 50,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['menu_item_id', 'quantity'],
          properties: {
            menu_item_id: { type: 'string', format: 'uuid' },
            quantity: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
      },
      delivery_address: {
        type: 'object',
        additionalProperties: false,
        required: ['line1', 'city', 'postal_code', 'lat', 'lng'],
        properties: {
          line1: { type: 'string', minLength: 1, maxLength: 200 },
          city: { type: 'string', minLength: 1, maxLength: 100 },
          postal_code: { type: 'string', minLength: 1, maxLength: 20 },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -180, maximum: 180 },
        },
      },
    },
  },
} as const;

export const orderParamsSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'string', format: 'uuid' } },
  },
} as const;

export const statusTransitionSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['newStatus'],
    properties: {
      newStatus: { type: 'string', enum: [...ORDER_STATUSES] },
    },
  },
} as const;

export const idempotencyKeySchema = {
  type: 'string',
  minLength: 8,
  maxLength: 128,
} as const;
