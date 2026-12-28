export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
export type ActorRole = 'admin' | 'customer' | 'restaurant' | 'rider';

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  total: number;
  currency?: string;
  payment_status?: PaymentStatus;
  created_at?: string;
  delivery_address?: Record<string, unknown>;
}

export interface CreateOrderItem {
  menu_item_id: string;
  quantity: number;
}

export interface CreateOrderInput {
  restaurant_id: string;
  items: CreateOrderItem[];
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

export interface CatalogRestaurant {
  id: string;
  name: string;
  city: string;
  postal_code?: string | null;
}

export interface CatalogMenuItem {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  currency: string;
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
}

export interface AcceptOfferResponse {
  assignment_id: string;
  order_id: string;
  rider_id: string;
  offer_id: string;
  assigned_at: string;
}

export interface RiderLocationResponse {
  accepted: true;
  location_recorded_at: string;
  last_seen_at: string;
}

export interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    request_id?: string;
    details?: unknown[];
  };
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
