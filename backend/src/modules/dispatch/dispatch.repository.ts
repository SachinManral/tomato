import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import { withTransaction } from '../../plugins/postgres.js';

export interface OfferCreatedResult {
  outcome: 'offered';
  offer: {
    offerId: string;
    orderId: string;
    riderId: string;
    expiresAt: Date;
    cycleNumber: number;
  };
  candidateCount: number;
  reservationConflicts: number;
  readyToOfferLatencyMs: number;
}

export interface DispatchIgnoredResult {
  outcome: 'ignored';
  reason: 'not_found' | 'not_ready' | 'already_assigned' | 'offer_already_pending';
  offerId?: string;
  riderId?: string;
  expiresAt?: Date;
}

export interface DispatchRetryResult {
  outcome: 'retry_scheduled';
  delaySeconds: number;
  attemptCount: number;
  cycleNumber: number;
  candidateCount: number;
  reservationConflicts: number;
}

export interface DispatchExhaustedResult {
  outcome: 'exhausted';
  attemptCount: number;
  candidateCount: number;
  reservationConflicts: number;
}

export type DispatchAttemptResult =
  OfferCreatedResult | DispatchIgnoredResult | DispatchRetryResult | DispatchExhaustedResult;

export interface AcceptOfferResult {
  assignmentId: string;
  orderId: string;
  riderId: string;
  offerId: string;
  assignedAt: Date;
}

export interface ExpireOfferResult {
  expired: boolean;
  reason?: 'not_found' | 'not_pending' | 'not_yet_expired';
  orderId?: string;
  riderId?: string;
  orderStillReady?: boolean;
}

export interface AttemptDispatchInput {
  orderId: string;
  radiusMeters: number;
  offlineAfterSeconds: number;
  offerTtlSeconds: number;
  maxRetryDelaySeconds: number;
  maxAttempts: number;
}

interface LockedOrderRow {
  id: string;
  status: string;
  updated_at: Date;
  restaurant_lat: number;
  restaurant_lng: number;
}

interface DispatchStateRow {
  order_id: string;
  status: string;
  cycle_number: number;
  attempt_count: number;
  attempted_rider_ids: string[];
}

interface CandidateRow {
  rider_actor_id: string;
  distance_meters: number | string;
}

interface LockedRiderRow {
  actor_id: string;
  capacity: number;
  active_load: number;
  reserved_load: number;
  is_active: boolean;
  is_available: boolean;
  actor_is_active: boolean;
  is_fresh: boolean;
}

export class DispatchRepository {
  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>) {}

  async attemptDispatchForOrder(input: AttemptDispatchInput): Promise<DispatchAttemptResult> {
    return withTransaction(this.pool, async (client) => {
      const orderResult = await client.query<LockedOrderRow>(
        `SELECT o.id, o.status, o.updated_at, r.lat AS restaurant_lat, r.lng AS restaurant_lng
         FROM orders o
         INNER JOIN restaurants r ON r.id = o.restaurant_id
         WHERE o.id = $1
         FOR UPDATE OF o`,
        [input.orderId],
      );
      const order = orderResult.rows[0];
      if (!order) {
        return { outcome: 'ignored', reason: 'not_found' };
      }

      if (order.status !== 'READY') {
        if (order.status === 'CANCELLED') {
          await client.query(
            `UPDATE dispatch_states
             SET status = 'CANCELLED', next_retry_at = NULL, updated_at = NOW()
             WHERE order_id = $1`,
            [order.id],
          );
        }
        return { outcome: 'ignored', reason: 'not_ready' };
      }

      const activeAssignment = await client.query<{ id: string }>(
        `SELECT id FROM order_assignments WHERE order_id = $1 AND status = 'ACTIVE'`,
        [order.id],
      );
      if (activeAssignment.rows.length > 0) {
        await client.query(
          `INSERT INTO dispatch_states (order_id, status)
           VALUES ($1, 'ASSIGNED')
           ON CONFLICT (order_id) DO UPDATE
             SET status = 'ASSIGNED', next_retry_at = NULL, updated_at = NOW()`,
          [order.id],
        );
        return { outcome: 'ignored', reason: 'already_assigned' };
      }

      const pendingOfferResult = await client.query<{
        id: string;
        rider_actor_id: string;
        expires_at: Date;
        is_unexpired: boolean;
      }>(
        `SELECT id, rider_actor_id, expires_at, (expires_at > NOW()) AS is_unexpired
         FROM rider_offers
         WHERE order_id = $1 AND status = 'PENDING'
         FOR UPDATE`,
        [order.id],
      );
      const pendingOffer = pendingOfferResult.rows[0];
      if (pendingOffer) {
        if (pendingOffer.is_unexpired) {
          return {
            outcome: 'ignored',
            reason: 'offer_already_pending',
            offerId: pendingOffer.id,
            riderId: pendingOffer.rider_actor_id,
            expiresAt: pendingOffer.expires_at,
          };
        }

        // Expire stale pending offer if delayed queue job has not run yet.
        await this.expireLockedOffer(
          client,
          pendingOffer.id,
          pendingOffer.rider_actor_id,
          order.id,
          false,
        );
      }

      const stateResult = await client.query<DispatchStateRow>(
        `INSERT INTO dispatch_states (order_id, status, cycle_number, attempt_count, attempted_rider_ids)
         VALUES ($1, 'SEARCHING', 1, 0, '{}')
         ON CONFLICT (order_id) DO UPDATE
           SET status = 'SEARCHING', updated_at = NOW()
         RETURNING order_id, status, cycle_number, attempt_count, attempted_rider_ids`,
        [order.id],
      );
      const state = stateResult.rows[0]!;
      const excludedIds = state.attempted_rider_ids;

      const candidatesResult = await client.query<CandidateRow>(
        `SELECT rider.actor_id AS rider_actor_id,
                ST_Distance(
                  rider.location,
                  ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography
                ) AS distance_meters
         FROM riders AS rider
         INNER JOIN actors AS actor ON actor.id = rider.actor_id
         WHERE actor.actor_type = 'rider'
           AND actor.is_active = TRUE
           AND rider.is_active = TRUE
           AND rider.is_available = TRUE
           AND rider.location IS NOT NULL
           AND rider.last_seen_at >= NOW() - ($4 * INTERVAL '1 second')
           AND rider.active_load + rider.reserved_load < rider.capacity
           AND NOT (rider.actor_id = ANY($5::uuid[]))
           AND ST_DWithin(
             rider.location,
             ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
             $1
           )
         ORDER BY distance_meters ASC, rider.actor_id ASC
         LIMIT 25`,
        [
          input.radiusMeters,
          order.restaurant_lng,
          order.restaurant_lat,
          input.offlineAfterSeconds,
          excludedIds,
        ],
      );

      let reservationConflicts = 0;

      for (const candidate of candidatesResult.rows) {
        const lockedRiderResult = await client.query<LockedRiderRow>(
          `SELECT r.actor_id,
                  r.capacity,
                  r.active_load,
                  r.reserved_load,
                  r.is_active,
                  r.is_available,
                  a.is_active AS actor_is_active,
                  (r.last_seen_at IS NOT NULL AND r.last_seen_at >= NOW() - ($2 * INTERVAL '1 second')) AS is_fresh
           FROM riders AS r
           INNER JOIN actors AS a ON a.id = r.actor_id
           WHERE r.actor_id = $1 AND a.actor_type = 'rider'
           FOR UPDATE OF r`,
          [candidate.rider_actor_id, input.offlineAfterSeconds],
        );
        const rider = lockedRiderResult.rows[0];
        if (
          !rider ||
          !rider.actor_is_active ||
          !rider.is_active ||
          !rider.is_available ||
          !rider.is_fresh ||
          rider.active_load + rider.reserved_load >= rider.capacity
        ) {
          reservationConflicts += 1;
          continue;
        }

        const reservedUpdate = await client.query<{ reserved_load: number }>(
          `UPDATE riders
           SET reserved_load = reserved_load + 1,
               updated_at = NOW()
           WHERE actor_id = $1
             AND active_load + reserved_load < capacity
           RETURNING reserved_load`,
          [rider.actor_id],
        );
        if (reservedUpdate.rows.length === 0) {
          reservationConflicts += 1;
          continue;
        }

        const offerInsert = await client.query<{
          id: string;
          order_id: string;
          rider_actor_id: string;
          expires_at: Date;
        }>(
          `INSERT INTO rider_offers (order_id, rider_actor_id, status, expires_at, dispatch_cycle)
           VALUES ($1, $2, 'PENDING', NOW() + ($3 * INTERVAL '1 second'), $4)
           RETURNING id, order_id, rider_actor_id, expires_at`,
          [order.id, rider.actor_id, input.offerTtlSeconds, state.cycle_number],
        );
        const offer = offerInsert.rows[0]!;

        await client.query(
          `UPDATE dispatch_states
           SET status = 'OFFERED',
               attempt_count = attempt_count + 1,
               attempted_rider_ids = CASE
                 WHEN $2 = ANY(attempted_rider_ids) THEN attempted_rider_ids
                 ELSE array_append(attempted_rider_ids, $2)
               END,
               last_candidate_count = $3,
               next_retry_at = NULL,
               last_error = NULL,
               updated_at = NOW()
           WHERE order_id = $1`,
          [order.id, rider.actor_id, candidatesResult.rows.length],
        );

        await client.query(
          `INSERT INTO order_events (order_id, actor_id, previous_status, new_status, metadata)
           VALUES ($1, $2, 'READY', 'READY', $3::jsonb)`,
          [
            order.id,
            rider.actor_id,
            JSON.stringify({
              event: 'offer_created',
              offer_id: offer.id,
              rider_id: rider.actor_id,
              expires_at: offer.expires_at.toISOString(),
            }),
          ],
        );

        return {
          outcome: 'offered',
          offer: {
            offerId: offer.id,
            orderId: offer.order_id,
            riderId: offer.rider_actor_id,
            expiresAt: offer.expires_at,
            cycleNumber: state.cycle_number,
          },
          candidateCount: candidatesResult.rows.length,
          reservationConflicts,
          readyToOfferLatencyMs: Math.max(0, Date.now() - order.updated_at.getTime()),
        };
      }

      const nextAttemptCount = state.attempt_count + 1;
      if (nextAttemptCount >= input.maxAttempts) {
        await client.query(
          `UPDATE dispatch_states
           SET status = 'EXHAUSTED',
               attempt_count = $2,
               last_candidate_count = $3,
               next_retry_at = NULL,
               last_error = 'No eligible rider available after maximum attempts',
               updated_at = NOW()
           WHERE order_id = $1`,
          [order.id, nextAttemptCount, candidatesResult.rows.length],
        );
        return {
          outcome: 'exhausted',
          attemptCount: nextAttemptCount,
          candidateCount: candidatesResult.rows.length,
          reservationConflicts,
        };
      }

      const delaySeconds = Math.min(
        input.maxRetryDelaySeconds,
        Math.max(2, Math.pow(2, Math.min(6, nextAttemptCount))),
      );
      const nextCycle = state.cycle_number + 1;

      await client.query(
        `UPDATE dispatch_states
         SET status = 'RETRY_WAIT',
             cycle_number = $2,
             attempt_count = $3,
             attempted_rider_ids = '{}',
             last_candidate_count = $4,
             next_retry_at = NOW() + ($5 * INTERVAL '1 second'),
             last_error = 'No eligible rider available; scheduled retry',
             updated_at = NOW()
         WHERE order_id = $1`,
        [order.id, nextCycle, nextAttemptCount, candidatesResult.rows.length, delaySeconds],
      );

      return {
        outcome: 'retry_scheduled',
        delaySeconds,
        attemptCount: nextAttemptCount,
        cycleNumber: nextCycle,
        candidateCount: candidatesResult.rows.length,
        reservationConflicts,
      };
    });
  }

  async acceptOffer(riderActorId: string, offerId: string): Promise<AcceptOfferResult> {
    return withTransaction(this.pool, async (client) => {
      const lookup = await client.query<{
        id: string;
        order_id: string;
        rider_actor_id: string;
      }>(`SELECT id, order_id, rider_actor_id FROM rider_offers WHERE id = $1`, [offerId]);
      const found = lookup.rows[0];
      if (!found) {
        throw new AppError('OFFER_NOT_FOUND', 'Offer not found', 404);
      }
      if (found.rider_actor_id !== riderActorId) {
        throw new AppError('RESOURCE_FORBIDDEN', 'A rider can only accept their own offers', 403);
      }

      const orderResult = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM orders WHERE id = $1 FOR UPDATE`,
        [found.order_id],
      );
      const order = orderResult.rows[0];
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      }

      const offerResult = await client.query<{
        id: string;
        status: string;
        is_unexpired: boolean;
      }>(
        `SELECT id, status, (expires_at > NOW()) AS is_unexpired
         FROM rider_offers
         WHERE id = $1
         FOR UPDATE`,
        [offerId],
      );
      const offer = offerResult.rows[0]!;

      const riderResult = await client.query<{
        actor_id: string;
        capacity: number;
        active_load: number;
        reserved_load: number;
        is_active: boolean;
        actor_is_active: boolean;
      }>(
        `SELECT r.actor_id, r.capacity, r.active_load, r.reserved_load, r.is_active, a.is_active AS actor_is_active
         FROM riders AS r
         INNER JOIN actors AS a ON a.id = r.actor_id
         WHERE r.actor_id = $1 AND a.actor_type = 'rider'
         FOR UPDATE OF r`,
        [riderActorId],
      );
      const rider = riderResult.rows[0];
      if (!rider || !rider.is_active || !rider.actor_is_active) {
        throw new AppError('RIDER_INACTIVE', 'Rider is not active', 409);
      }

      if (offer.status === 'ACCEPTED') {
        throw new AppError('OFFER_ALREADY_ACCEPTED', 'This offer has already been accepted', 409);
      }
      if (offer.status === 'EXPIRED' || (offer.status === 'PENDING' && !offer.is_unexpired)) {
        throw new AppError('OFFER_EXPIRED', 'This offer has expired', 409);
      }
      if (offer.status !== 'PENDING') {
        throw new AppError('OFFER_NOT_PENDING', 'This offer is no longer pending', 409);
      }
      if (order.status !== 'READY') {
        throw new AppError('ORDER_NOT_READY', 'Order is no longer ready for assignment', 409);
      }

      const existingAssignment = await client.query<{ id: string }>(
        `SELECT id FROM order_assignments WHERE order_id = $1 AND status = 'ACTIVE'`,
        [order.id],
      );
      if (existingAssignment.rows.length > 0) {
        throw new AppError('ORDER_ALREADY_ASSIGNED', 'Order already has an active rider', 409);
      }

      if (rider.reserved_load < 1 || rider.active_load + rider.reserved_load > rider.capacity) {
        throw new AppError('RIDER_CAPACITY_INVALID', 'Rider reservation state is invalid', 409);
      }

      const offerUpdate = await client.query<{ id: string }>(
        `UPDATE rider_offers
         SET status = 'ACCEPTED',
             responded_at = NOW()
         WHERE id = $1
           AND status = 'PENDING'
           AND expires_at > NOW()
         RETURNING id`,
        [offerId],
      );
      if (offerUpdate.rows.length === 0) {
        throw new AppError('OFFER_EXPIRED', 'This offer has expired', 409);
      }

      const riderUpdate = await client.query<{ actor_id: string }>(
        `UPDATE riders
         SET reserved_load = reserved_load - 1,
             active_load = active_load + 1,
             updated_at = NOW()
         WHERE actor_id = $1
           AND reserved_load >= 1
           AND active_load + reserved_load <= capacity
         RETURNING actor_id`,
        [riderActorId],
      );
      if (riderUpdate.rows.length === 0) {
        throw new AppError('RIDER_CAPACITY_INVALID', 'Failed to convert rider reservation', 409);
      }

      const assignmentResult = await client.query<{
        id: string;
        order_id: string;
        rider_actor_id: string;
        offer_id: string;
        assigned_at: Date;
      }>(
        `INSERT INTO order_assignments (order_id, rider_actor_id, offer_id, status)
         VALUES ($1, $2, $3, 'ACTIVE')
         RETURNING id, order_id, rider_actor_id, offer_id, assigned_at`,
        [order.id, riderActorId, offerId],
      );
      const assignment = assignmentResult.rows[0]!;

      await client.query(
        `INSERT INTO dispatch_states (order_id, status, next_retry_at)
         VALUES ($1, 'ASSIGNED', NULL)
         ON CONFLICT (order_id) DO UPDATE
           SET status = 'ASSIGNED', next_retry_at = NULL, updated_at = NOW()`,
        [order.id],
      );

      await client.query(
        `INSERT INTO order_events (order_id, actor_id, previous_status, new_status, metadata)
         VALUES ($1, $2, 'READY', 'READY', $3::jsonb)`,
        [
          order.id,
          riderActorId,
          JSON.stringify({
            event: 'offer_accepted',
            offer_id: offerId,
            assignment_id: assignment.id,
            rider_id: riderActorId,
          }),
        ],
      );

      await client.query(
        `INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload)
         VALUES ($1, 'order.assigned', 'order', $1, $2::jsonb)`,
        [
          order.id,
          JSON.stringify({
            order_id: order.id,
            assignment_id: assignment.id,
            offer_id: offerId,
            rider_id: riderActorId,
          }),
        ],
      );

      return {
        assignmentId: assignment.id,
        orderId: assignment.order_id,
        riderId: assignment.rider_actor_id,
        offerId: assignment.offer_id,
        assignedAt: assignment.assigned_at,
      };
    });
  }

  async expireOfferIfPending(offerId: string): Promise<ExpireOfferResult> {
    return withTransaction(this.pool, async (client) => {
      const lookup = await client.query<{
        id: string;
        order_id: string;
        rider_actor_id: string;
      }>(`SELECT id, order_id, rider_actor_id FROM rider_offers WHERE id = $1`, [offerId]);
      const found = lookup.rows[0];
      if (!found) {
        return { expired: false, reason: 'not_found' };
      }

      const orderResult = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM orders WHERE id = $1 FOR UPDATE`,
        [found.order_id],
      );
      const order = orderResult.rows[0];

      const offerResult = await client.query<{
        id: string;
        status: string;
        is_expired: boolean;
      }>(
        `SELECT id, status, (expires_at <= NOW()) AS is_expired
         FROM rider_offers
         WHERE id = $1
         FOR UPDATE`,
        [offerId],
      );
      const offer = offerResult.rows[0];
      if (!offer || offer.status !== 'PENDING') {
        return { expired: false, reason: 'not_pending', orderId: found.order_id };
      }
      if (!offer.is_expired) {
        return { expired: false, reason: 'not_yet_expired', orderId: found.order_id };
      }

      const orderStillReady = order?.status === 'READY';
      await this.expireLockedOffer(
        client,
        offer.id,
        found.rider_actor_id,
        found.order_id,
        orderStillReady,
      );

      return {
        expired: true,
        orderId: found.order_id,
        riderId: found.rider_actor_id,
        orderStillReady,
      };
    });
  }

  async findRecoverableWork(): Promise<{
    readyOrderIdsWithoutOffer: string[];
    pendingOffers: Array<{
      offerId: string;
      orderId: string;
      riderId: string;
      expiresAt: Date;
      remainingDelayMs: number;
    }>;
  }> {
    const pendingOffersResult = await this.pool.query<{
      offer_id: string;
      order_id: string;
      rider_actor_id: string;
      expires_at: Date;
      remaining_delay_ms: number;
    }>(
      `SELECT id AS offer_id,
              order_id,
              rider_actor_id,
              expires_at,
              GREATEST(0, ROUND(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000))::integer AS remaining_delay_ms
       FROM rider_offers
       WHERE status = 'PENDING'
       ORDER BY expires_at ASC
       LIMIT 200`,
    );

    const readyOrdersResult = await this.pool.query<{ id: string }>(
      `SELECT o.id
       FROM orders o
       LEFT JOIN order_assignments oa ON oa.order_id = o.id AND oa.status = 'ACTIVE'
       LEFT JOIN rider_offers ro ON ro.order_id = o.id AND ro.status = 'PENDING'
       LEFT JOIN dispatch_states ds ON ds.order_id = o.id
       WHERE o.status = 'READY'
         AND oa.id IS NULL
         AND ro.id IS NULL
         AND (
           ds.order_id IS NULL
           OR (ds.status = 'SEARCHING')
           OR (ds.status = 'RETRY_WAIT' AND ds.next_retry_at <= NOW())
         )
       ORDER BY o.updated_at ASC
       LIMIT 100`,
    );

    return {
      readyOrderIdsWithoutOffer: readyOrdersResult.rows.map((r) => r.id),
      pendingOffers: pendingOffersResult.rows.map((r) => ({
        offerId: r.offer_id,
        orderId: r.order_id,
        riderId: r.rider_actor_id,
        expiresAt: r.expires_at,
        remainingDelayMs: Math.max(0, Number(r.remaining_delay_ms)),
      })),
    };
  }

  private async expireLockedOffer(
    client: PoolClient,
    offerId: string,
    riderActorId: string,
    orderId: string,
    orderStillReady: boolean,
  ): Promise<void> {
    await client.query(`SELECT actor_id FROM riders WHERE actor_id = $1 FOR UPDATE`, [
      riderActorId,
    ]);

    const updated = await client.query<{ id: string }>(
      `UPDATE rider_offers
       SET status = 'EXPIRED',
           responded_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id`,
      [offerId],
    );
    if (updated.rows.length === 0) {
      return;
    }

    await client.query(
      `UPDATE riders
       SET reserved_load = reserved_load - 1,
           updated_at = NOW()
       WHERE actor_id = $1 AND reserved_load >= 1`,
      [riderActorId],
    );

    await client.query(
      `INSERT INTO dispatch_states (order_id, status, attempted_rider_ids)
       VALUES ($1, 'SEARCHING', ARRAY[$2]::uuid[])
       ON CONFLICT (order_id) DO UPDATE
         SET status = CASE WHEN dispatch_states.status = 'ASSIGNED' THEN 'ASSIGNED' ELSE 'SEARCHING' END,
             attempted_rider_ids = CASE
               WHEN $2 = ANY(dispatch_states.attempted_rider_ids) THEN dispatch_states.attempted_rider_ids
               ELSE array_append(dispatch_states.attempted_rider_ids, $2)
             END,
             updated_at = NOW()`,
      [orderId, riderActorId],
    );

    await client.query(
      `INSERT INTO order_events (order_id, actor_id, previous_status, new_status, metadata)
       VALUES ($1, $2, 'READY', 'READY', $3::jsonb)`,
      [
        orderId,
        riderActorId,
        JSON.stringify({
          event: 'offer_expired',
          offer_id: offerId,
          rider_id: riderActorId,
        }),
      ],
    );

    await client.query(
      `INSERT INTO outbox (order_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1, 'order.offer.expired', 'order', $1, $2::jsonb)`,
      [
        orderId,
        JSON.stringify({
          order_id: orderId,
          offer_id: offerId,
          rider_id: riderActorId,
          order_still_ready: orderStillReady,
        }),
      ],
    );
  }
}
