import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Env } from '../../config/env.js';
import { EVAL_LIMITS } from '../eval/eval.service.js';
import type { CreateOrderInput, OrderStatus, PaymentStatus } from './orders.types.js';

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
            quantity: { type: 'integer', minimum: 1 },
          },
        },
      },
      delivery_address: {
        type: 'object',
        additionalProperties: false,
        required: ['line1', 'city', 'postal_code', 'lat', 'lng'],
        properties: {
          line1: { type: 'string', minLength: 1 },
          city: { type: 'string', minLength: 1 },
          postal_code: { type: 'string', minLength: 1 },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -180, maximum: 180 },
        },
      },
    },
  } as const;
}

export const orderResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'status', 'total'],
  properties: {
    id: { type: 'string' },
    status: {
      type: 'string',
      enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
    },
    total: { type: 'number' },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
  } as const;
}

export const idempotencyKeySchema = {
  type: 'string',
  minLength: 8,
  maxLength: 128,
};

export const statusTransitionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['newStatus'],
  properties: {
    newStatus: {
      type: 'string',
      enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
    },
  } as const;
}