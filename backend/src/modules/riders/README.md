# Riders module

Own rider profile/capacity, latest location, freshness and rider-facing offer reads.

## Implemented

- `POST /api/riders/:id/location`: rider self-service or admin update, strict coordinate/telemetry validation, 1 KiB request cap and Redis-backed token-scoped rate limit (30/minute).
- Latest coordinates are stored in PostGIS geography. `location_recorded_at` stores the accepted sample time; `last_seen_at` is set by the server on receipt.
- Samples older than the 60-second freshness window, more than 30 seconds ahead of server time, or not newer than the last accepted sample are rejected. Rejected samples do not refresh presence.
- `GET /api/riders/:id/offers`: returns only pending and unexpired offers in the exact `{ offers: [{ offer_id, order_id }] }` shape.

## Dispatch integration

Use `RidersRepository.findEligibleRiders` for PostGIS radius filtering and nearest-first ordering. It excludes inactive actors/profiles, unavailable riders, stale locations and riders with no remaining capacity. PostgreSQL is authoritative; Redis GEO is deferred until benchmarks justify it.

Offer creation, capacity reservation, acceptance and expiry transitions belong to Phase 6. The Phase 5 pending-offer table is the durable base for those operations.
