# Worker processes

Keep worker entry points separate from HTTP route handlers. Start the standalone worker runtime with `npm run worker:dev` (development) or `npm run worker:start` (`node dist/worker.js`).

Implemented consumers in `src/worker.ts`:

- `OutboxPublisher` (`src/events/outbox-publisher.ts`): claims unpublished `outbox` rows via `FOR UPDATE SKIP LOCKED` with a bounded lease (`locked_until`), enqueues `dispatch-order` jobs for both `READY` transitions and `order.offer.expired` progressions outside the DB transaction, and marks `published_at` or applies exponential backoff on Redis failure.
- `DispatchWorker` (`src/workers/dispatch.worker.ts`): reloads authoritative `READY` order state, ranks eligible nearby riders via PostGIS, atomically reserves capacity (`reserved_load + 1`) and inserts a `PENDING` offer with `expires_at`, schedules delayed `expire-offer` jobs, and handles bounded no-rider retries.
- `OfferExpiryWorker` (`src/workers/offer-expiry.worker.ts`): expires still-`PENDING` offers past `expires_at`, releases `reserved_load` once, records `attempted_rider_ids`, and enqueues the next candidate progression (backed by durable `order.offer.expired` outbox routing).
- `recoverPendingDispatchWork` (`src/worker.ts`): on worker startup, rehydrates all `PENDING` offers (both unexpired with remaining TTL delay and already-expired with `0ms` delay) plus `READY` orders without an active offer/assignment.

Every job is at-least-once and idempotent. PostgreSQL remains the source of truth; BullMQ delayed jobs are wake-up triggers only.
