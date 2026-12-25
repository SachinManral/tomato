# Tomato Live — architecture

## System overview

```mermaid
flowchart LR
  C[Customer / Restaurant / Rider / Admin] --> FE[Next.js frontend]
  FE --> API[Fastify API]
  API --> PG[(PostgreSQL + PostGIS)]
  API --> R[(Redis)]
  API --> Q[BullMQ queues]
  Q --> W[Dispatch / expiry workers]
  W --> PG
  W --> R
  PG --> O[Outbox publisher]
  O --> R
  R --> RT[Realtime gateway / SSE]
  RT --> FE
  PAY[Mock payment provider] --> WH[Payment webhook]
  WH --> API
  API --> AI[Support orchestration]
  AI --> TOOLS[Order / ETA / delay tools]
  TOOLS --> PG
```

## Runtime boundaries

### Backend API

Owns authentication, authorization, validation, order commands, status transitions, locations, payment webhook verification, evaluator actor provisioning, support orchestration and SSE authorization. It publishes durable events and enqueues work; it does not execute dispatch search in the request lifecycle.

### Async workers

- `dispatch`: consumes order-ready jobs, queries candidates, reserves/creates an offer and schedules expiry.
- `offer-expiry`: checks durable `expires_at`, expires only still-pending offers, then schedules the next candidate.
- `outbox-publisher`: relays committed outbox events to Redis/queue without losing events on process restarts.
- `rider-presence`: marks riders offline based on `last_seen_at`; correctness checks also apply staleness at query time.

### Frontend

A separate Next.js application. It consumes REST and SSE APIs. It cannot decide authoritative order status or assignment. Its optional 3D layer is a visualisation only.

## Key invariants

1. One order can have at most one active offer/assignment at a time.
2. A rider's reserved/active load cannot exceed `capacity`.
3. A pending offer is acceptable only while `status = PENDING` and server time is before `expires_at`.
4. An order reaches ACCEPTED only after verified payment succeeds and a valid restaurant/order acceptance transition occurs as defined by the domain policy.
5. Status transitions are checked against a central state machine and persisted with optimistic version or row lock protection.
6. Queue delivery is at-least-once; every worker operation is idempotent.
7. Support responses are grounded in database tool results; unknown state is reported as unknown.

## Suggested data model

| Entity | Important fields / constraints |
|---|---|
| users | `id`, `role`, credential hash / auth subject, timestamps |
| restaurants | `id`, `user_id`, `name`, `location geography(Point,4326)`, active flag |
| customers | `id`, `user_id`, profile fields |
| riders | `id`, `user_id`, `capacity`, `is_active`, `last_seen_at`, `current_load`, version |
| rider_locations | `rider_id`, `location geography(Point,4326)`, `recorded_at`; latest row/index and optional history retention |
| orders | `id`, `customer_id`, `restaurant_id`, `status`, `total`, payment state, destination geography, version, timestamps |
| order_items | `id`, `order_id`, item snapshot, quantity, unit price |
| idempotency_keys | actor scope + key unique, request hash, response snapshot, expiry |
| payment_events | provider event ID unique, type, order ID, amount, processed timestamp |
| rider_offers | `id`, `order_id`, `rider_id`, status, `expires_at`, created/accepted timestamps; one active offer per order partial unique index |
| assignments | `id`, `order_id` unique, `rider_id`, status, assigned timestamp, release timestamp |
| outbox_events | ID, aggregate, event type, JSON payload, created/published timestamps |
| order_events | order ID, monotonic sequence, type, payload, timestamp for SSE replay |

The actual migration must decide whether rider capacity is reserved at offer creation or acceptance. Safest initial policy: reserve one rider slot for a pending offer and release it on decline/expiry; do not allow a rider to receive simultaneous offers that collectively exceed remaining capacity.

## Dispatch transaction sketch

1. Claim the ready order through a transaction and verify it has no active offer or assignment.
2. Query nearby riders within configured radius, filtered by active status, `last_seen_at >= now() - 60s`, available capacity, and no disqualifying state. Order by geography distance and stable tie-breaker.
3. Reserve a slot and create a PENDING offer with `expires_at = now() + interval '30 seconds'` using row-level locking / conditional update.
4. Commit offer and outbox event. Notify rider and schedule expiry job.
5. On accept, transactionally compare-and-set pending offer with `expires_at > now()`, re-check rider capacity and order status, then create unique assignment and release offer reservation bookkeeping.
6. Expiry worker re-reads durable state. If offer is still pending and expired, mark expired, release reservation, and enqueue next candidate attempt.

The exact lock/index strategy must be demonstrated by integration tests. A Redis lock alone is not the invariant boundary.

## Location scale

At five-second intervals, one continuously active rider emits 12 pings/minute. Use an indexed latest-location representation for dispatch queries and keep history separately with a retention/aggregation policy. PostGIS handles radius and distance ordering. Redis GEO can cache online locations for fast candidate narrowing, but PostgreSQL remains authoritative for eligibility and reservations. Avoid writing multiple unbounded history records per ping unless product requirements demand it.

## Realtime and ETA

Persist order events with monotonic sequence IDs. SSE endpoint authorizes the customer (and permitted admin/restaurant roles), replays events after `Last-Event-ID`, then streams live updates with heartbeat comments. Publish rider coordinates only to the order's authorized subscribers. ETA should be derived from route distance/duration when available; fallback may use straight-line distance and a documented conservative speed estimate. Label fallback ETA as estimated and never fabricate location when stale.

## AI support boundary

The model may select from explicit tools such as `get_order_status(order_id, actor_id)`, `get_latest_rider_location(order_id, actor_id)`, `get_order_event_timeline(order_id, actor_id)` and `classify_delay(order_snapshot, event_timeline)`. The tool layer enforces ownership and returns typed facts. The model must answer from those results only; on missing data it must say it cannot verify. Persist classification as an ops annotation with model/version and evidence fields, not as an authoritative order status.

## Deployment shape

One repository, multiple processes from one backend image: `api`, `worker`, `scheduler` (optional). Frontend is built/deployed separately. PostgreSQL/PostGIS and Redis are managed or provisioned services. Configure health/readiness endpoints and graceful worker shutdown. Scale workers horizontally only after race tests pass.
