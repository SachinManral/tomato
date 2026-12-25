/**
 * Implement these as authenticated application tools backed by repositories.
 * The model must never supply authoritative status/location itself.
 */
export interface SupportTools {
  getOrderSnapshot(input: { orderId: string; actorId: string }): Promise<{
    id: string;
    status: string;
    total: number;
    updatedAt: string;
  } | null>;
  getLatestRiderLocation(input: { orderId: string; actorId: string }): Promise<{
    lat: number;
    lng: number;
    recordedAt: string;
    stale: boolean;
  } | null>;
  getOrderTimeline(input: { orderId: string; actorId: string }): Promise<
    Array<{
      type: string;
      occurredAt: string;
      metadata: Record<string, unknown>;
    }>
  >;
}
