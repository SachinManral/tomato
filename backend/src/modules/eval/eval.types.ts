export interface CreateEvalActorsRequest {
  riders: number;
  restaurants: number;
  customers: number;
  near: { lat: number; lng: number };
  rider_capacity: number;
}

export interface CreateEvalActorsResponse {
  riders: Array<{ id: string; token: string; capacity: number }>;
  restaurants: Array<{ id: string; token: string }>;
  customers: Array<{ id: string; token: string }>;
}
