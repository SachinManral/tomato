# Dispatch module

Dispatch is an asynchronous queue consumer (`src/workers/dispatch.worker.ts` + `src/modules/dispatch/dispatch.repository.ts`). It never executes inside an order HTTP request handler.

- **Candidate ranking:** PostGIS `ST_DWithin` / `ST_Distance` (SRID 4326) filters active, available, fresh (`last_seen_at` within `RIDER_OFFLINE_AFTER_SECONDS`), non-full riders within `DISPATCH_RADIUS_METERS`, excluding `attempted_rider_ids` in the current cycle.
- **Transactional reservation:** Locks `orders` → `rider_offers` → `riders` in consistent order, re-verifies `active_load + reserved_load < capacity`, increments `reserved_load`, and creates one `PENDING` offer (`uq_rider_offers_order_pending`).
- **Offer acceptance (`POST /api/riders/:id/offers/:offerId/accept`):** Locks `orders` → `rider_offers` → `riders`, verifies `status = 'PENDING'` and DB `NOW() < expires_at`, transitions `reserved_load - 1` and `active_load + 1`, and creates one `ACTIVE` row in `order_assignments` (`uq_order_assignments_order_active`).
- **Offer expiry & progression:** `OfferExpiryWorker` expires stale `PENDING` offers, releases `reserved_load`, and triggers the next candidate.
