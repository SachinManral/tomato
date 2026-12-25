import type { Pool } from 'pg';
import type { Env } from '../../config/env.js';
import type { ActorRole } from './auth/auth.types.js';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';

export interface Order {
  id: string;
  status: OrderStatus;
  total_minor: number;
  currency: string;
  customer_id: string;
  restaurant_id: string;
  payment_status: PaymentStatus;
  delivery_latitude: number;
  delivery_longitude: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  menu_item_id: string;
  quantity: number;
  name_snapshot: string;
  unit_price_minor: number;
  line_total_minor: number;
}

export interface CreateOrderInput {
  restaurant_id: string;
  items: Array<{
    menu_item_id: string;
    quantity: number;
  }>;
  delivery_address: {
    line1: string;
    city: string;
    postal_code: string;
    lat: number;
    lng: number;
  };
}

export interface CreateOrderResponse {
  id: string;
  status: OrderStatus;
  total: number;
  currency: string;
}

export interface IdempotencyKey {
  actorId: string;
  operation: string;
  key: string;
}

export interface OrderEvent {
  id: string;
  orderId: string;
  actorId: string;
  previousStatus: OrderStatus | null;
  newStatus: OrderStatus;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

export interface OutboxEvent {
  id: string;
  orderId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  publishedAt: string | null;
}