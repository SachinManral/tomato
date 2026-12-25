export interface RiderLocationInput {
  lat: number;
  lng: number;
  heading?: number;
  speed_mps?: number;
  recorded_at?: string;
}

export interface RiderLocationResult {
  locationRecordedAt: Date;
  lastSeenAt: Date;
}

export interface RiderOfferSummary {
  offer_id: string;
  order_id: string;
}

export interface NearbyRiderCandidate {
  rider_actor_id: string;
  distance_meters: number;
  available_capacity: number;
  last_seen_at: Date;
}
