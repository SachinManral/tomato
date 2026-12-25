import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import type {
  NearbyRiderCandidate,
  RiderLocationInput,
  RiderLocationResult,
  RiderOfferSummary,
} from './riders.types.js';

interface RiderProfileRow {
  is_active: boolean;
  actor_is_active: boolean;
}

interface NearbyRiderRow {
  rider_actor_id: string;
  distance_meters: number | string;
  available_capacity: number;
  last_seen_at: Date;
}

export class RidersRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async updateLocation(
    riderActorId: string,
    input: RiderLocationInput,
    offlineAfterSeconds: number,
  ): Promise<RiderLocationResult> {
    const nowMs = Date.now();
    let recordedAt: Date | null = null;
    if (input.recorded_at !== undefined) {
      const parsed = Date.parse(input.recorded_at);
      if (!Number.isFinite(parsed)) {
        throw new AppError(
          'VALIDATION_ERROR',
          'recorded_at must be a valid ISO 8601 timestamp',
          400,
        );
      }
      if (parsed > nowMs + 30_000) {
        throw new AppError(
          'FUTURE_LOCATION_TIMESTAMP',
          'recorded_at is too far ahead of server time',
          400,
        );
      }
      if (parsed < nowMs - offlineAfterSeconds * 1000) {
        throw new AppError(
          'STALE_LOCATION_UPDATE',
          'The location sample is older than the rider freshness window',
          409,
        );
      }
      recordedAt = new Date(Math.min(parsed, nowMs));
    }

    const updated = await this.pool.query<{
      location_recorded_at: Date;
      last_seen_at: Date;
    }>(
      `UPDATE riders AS rider
       SET location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
           location_recorded_at = COALESCE($4::timestamptz, NOW()),
           last_seen_at = NOW(),
           heading_degrees = $5,
           speed_mps = $6,
           updated_at = NOW()
       WHERE rider.actor_id = $1
         AND rider.is_active = TRUE
         AND EXISTS (
           SELECT 1
           FROM actors AS actor
           WHERE actor.id = rider.actor_id
             AND actor.actor_type = 'rider'
             AND actor.is_active = TRUE
         )
         AND ($4::timestamptz IS NULL OR rider.location_recorded_at IS NULL
              OR rider.location_recorded_at < $4::timestamptz)
       RETURNING location_recorded_at, last_seen_at`,
      [
        riderActorId,
        input.lng,
        input.lat,
        recordedAt,
        input.heading ?? null,
        input.speed_mps ?? null,
      ],
    );

    const result = updated.rows[0];
    if (result) {
      return {
        locationRecordedAt: result.location_recorded_at,
        lastSeenAt: result.last_seen_at,
      };
    }

    const profile = await this.pool.query<RiderProfileRow>(
      `SELECT rider.is_active, actor.is_active AS actor_is_active
       FROM riders AS rider
       INNER JOIN actors AS actor ON actor.id = rider.actor_id
       WHERE rider.actor_id = $1 AND actor.actor_type = 'rider'`,
      [riderActorId],
    );
    const rider = profile.rows[0];
    if (!rider) {
      throw new AppError('RIDER_NOT_FOUND', 'Rider profile not found', 404);
    }
    if (!rider.is_active || !rider.actor_is_active) {
      throw new AppError('RIDER_INACTIVE', 'Inactive riders cannot update their location', 409);
    }
    throw new AppError(
      'OUT_OF_ORDER_LOCATION',
      'A newer location sample has already been stored',
      409,
    );
  }

  async findEligibleRiders(input: {
    lat: number;
    lng: number;
    radiusMeters: number;
    offlineAfterSeconds: number;
    limit?: number;
  }): Promise<NearbyRiderCandidate[]> {
    const result = await this.pool.query<NearbyRiderRow>(
      `SELECT rider.actor_id AS rider_actor_id,
              ST_Distance(
                rider.location,
                ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography
              ) AS distance_meters,
              (rider.capacity - rider.active_load - rider.reserved_load) AS available_capacity,
              rider.last_seen_at
       FROM riders AS rider
       INNER JOIN actors AS actor ON actor.id = rider.actor_id
       WHERE actor.actor_type = 'rider'
         AND actor.is_active = TRUE
         AND rider.is_active = TRUE
         AND rider.is_available = TRUE
         AND rider.location IS NOT NULL
         AND rider.last_seen_at >= NOW() - ($4 * INTERVAL '1 second')
         AND rider.active_load + rider.reserved_load < rider.capacity
         AND ST_DWithin(
           rider.location,
           ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
           $1
         )
       ORDER BY distance_meters ASC, rider.actor_id ASC
       LIMIT $5`,
      [input.radiusMeters, input.lng, input.lat, input.offlineAfterSeconds, input.limit ?? 100],
    );

    return result.rows.map((row) => ({
      rider_actor_id: row.rider_actor_id,
      distance_meters: Number(row.distance_meters),
      available_capacity: row.available_capacity,
      last_seen_at: row.last_seen_at,
    }));
  }

  async listPendingOffers(riderActorId: string): Promise<RiderOfferSummary[]> {
    const result = await this.pool.query<RiderOfferSummary>(
      `SELECT offer.id AS offer_id, offer.order_id
       FROM rider_offers AS offer
       INNER JOIN riders AS rider ON rider.actor_id = offer.rider_actor_id
       INNER JOIN actors AS actor
         ON actor.id = rider.actor_id
        AND actor.actor_type = 'rider'
        AND actor.is_active = TRUE
       WHERE offer.rider_actor_id = $1
         AND rider.is_active = TRUE
         AND offer.status = 'PENDING'
         AND offer.expires_at > NOW()
       ORDER BY offer.created_at ASC, offer.id ASC
       LIMIT 100`,
      [riderActorId],
    );
    return result.rows;
  }
}
