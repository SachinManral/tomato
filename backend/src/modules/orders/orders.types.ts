export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';

export interface CreateOrderInput {
  restaurant_id: string;
  items: Array<{ menu_item_id: string; quantity: number }>;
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
