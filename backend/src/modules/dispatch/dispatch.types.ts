export interface DispatchCandidate {
  riderId: string;
  distanceMeters: number;
  availableCapacity: number;
  lastSeenAt: Date;
}

export interface DispatchOffer {
  offerId: string;
  orderId: string;
  riderId: string;
  expiresAt: Date;
}

/** Worker operations must be idempotent; durable locking/uniqueness belongs in PostgreSQL. */
export interface DispatchRepository {
  claimReadyOrder(orderId: string): Promise<boolean>;
  findEligibleRiders(orderId: string, radiusMeters: number): Promise<DispatchCandidate[]>;
  createReservedOffer(
    orderId: string,
    riderId: string,
    ttlSeconds: number,
  ): Promise<DispatchOffer | null>;
  expireOfferIfPending(offerId: string, now: Date): Promise<boolean>;
  acceptOfferIfValid(offerId: string, riderId: string, now: Date): Promise<boolean>;
}
