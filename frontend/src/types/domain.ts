export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type ActorRole = 'admin' | 'customer' | 'restaurant' | 'rider';

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  total: number;
  currency?: string;
  payment_status?: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
  created_at?: string;
  delivery_address?: Record<string, unknown>;
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
}

export interface ApiHealth {
  status: string;
  service?: string;
}

export interface ApiReadiness {
  status: string;
  dependencies?: {
    postgres?: string;
    redis?: string;
  };
}
