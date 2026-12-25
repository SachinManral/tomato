export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  total: number;
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
}
