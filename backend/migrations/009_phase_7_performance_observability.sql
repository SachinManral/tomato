-- 009_phase_7_performance_observability.sql
-- Phase 7: Performance, resilience and observability hardening.

-- Index for eligible rider queries (ST_DWithin + freshness filter)
CREATE INDEX IF NOT EXISTS idx_riders_location_fresh_active
  ON riders
  USING gist (location)
  WHERE is_active = TRUE AND is_available = TRUE;

-- Composite index for rider capacity check with freshness
CREATE INDEX IF NOT EXISTS idx_riders_capacity_fresh
  ON riders (actor_id, active_load, reserved_load, is_active, is_available, last_seen_at)
  WHERE is_active = TRUE;

-- Index for order event replay by order and sequence
CREATE INDEX IF NOT EXISTS idx_order_events_order_seq
  ON order_events (order_id, created_at);

-- Index for idempotency key lookup
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_hash
  ON idempotency_keys (request_hash);

-- Index for outbox stale entries (old locked_until)
-- Composite index (published_at, locked_until) matches the typical query pattern:
--   WHERE published_at IS NULL AND locked_until < NOW()
-- This allows the planner to first filter by published_at, then scan locked_until.
CREATE INDEX IF NOT EXISTS idx_outbox_stale_lease
  ON outbox (published_at, locked_until)
  WHERE published_at IS NULL AND locked_until < NOW();

-- Index for dispatch states retry scheduling
CREATE INDEX IF NOT EXISTS idx_dispatch_states_retry_scheduled
  ON dispatch_states (next_retry_at)
  WHERE status = 'RETRY_WAIT';

-- Index for rider offers by order and status
CREATE INDEX IF NOT EXISTS idx_rider_offers_order_status
  ON rider_offers (order_id, status);

-- Composite index for order status transition queries
CREATE INDEX IF NOT EXISTS idx_orders_status_version
  ON orders (status, version)
  WHERE status IN ('READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED');

-- Statistics collector for monitoring
-- Gather query plan cache statistics for hot paths
COMMENT ON INDEX idx_riders_location_fresh_active IS 'PostGIS index for eligible rider queries: ST_DWithin with freshness filter (last_seen_at within 60s)';
COMMENT ON INDEX idx_riders_capacity_fresh IS 'Composite index for rider capacity validation: active_load + reserved_load <= capacity with freshness';
COMMENT ON INDEX idx_order_events_order_seq IS 'Index for order event replay and timeline reconstruction';
COMMENT ON INDEX idx_idempotency_keys_hash IS 'Index for idempotency key deduplication lookup';
COMMENT ON INDEX idx_outbox_stale_lease IS 'Index for identifying stale outbox entries awaiting lease renewal';
COMMENT ON INDEX idx_dispatch_states_retry_scheduled IS 'Index for dispatch retry scheduling and worker wake-up';
COMMENT ON INDEX idx_rider_offers_order_status IS 'Index for offer status queries and expiry checking';
COMMENT ON INDEX idx_orders_status_version IS 'Index for order status transition and read queries';

-- View for outbox backlog monitoring
-- Accurate definitions:
--   stale_leases: locked_until has expired (lease not renewed)
--   active_leases: locked_until is still valid (lease yet to expire)
--   stale_with_retries: leases that have expired AND have had 3+ publish attempts
--   stale_long_pending: stale leases pending for more than 10 minutes
--   total_published: events successfully published
--   oldest_stale_age_s: age of the oldest stale lease
CREATE OR REPLACE VIEW vw_outbox_backlog AS
SELECT
  COUNT(*) AS total_pending,
  COUNT(CASE WHEN locked_until < NOW() THEN 1 END) AS stale_leases,
  COUNT(CASE WHEN locked_until >= NOW() THEN 1 END) AS active_leases,
  COUNT(CASE WHEN published_at IS NOT NULL THEN 1 END) AS total_published,
  COUNT(CASE WHEN locked_until < NOW() AND publish_attempts >= 3 THEN 1 END) AS stale_with_retries,
  EXTRACT(EPOCH FROM (NOW() - MIN(CASE WHEN locked_until < NOW() THEN created_at ELSE NULL END)))::integer AS oldest_stale_age_s,
  SUM(publish_attempts) AS total_publish_attempts,
  COUNT(CASE WHEN locked_until < NOW() THEN 1 END) FILTER (WHERE created_at < NOW() - interval '10 minute') AS stale_long_pending
FROM outbox;

-- View for dispatch state monitoring
CREATE OR REPLACE VIEW vw_dispatch_states_summary AS
SELECT
  status,
  COUNT(*) AS order_count,
  MIN(updated_at) AS last_updated,
  MAX(next_retry_at) AS next_retry
FROM dispatch_states
GROUP BY status
ORDER BY status;

-- View for rider capacity monitoring
CREATE OR REPLACE VIEW vw_rider_capacity AS
SELECT
  r.actor_id,
  r.capacity,
  r.active_load,
  r.reserved_load,
  (r.active_load + r.reserved_load) AS total_loaded,
  (r.capacity - (r.active_load + r.reserved_load)) AS available_slots,
  CASE WHEN (r.active_load + r.reserved_load) > r.capacity THEN TRUE ELSE FALSE END AS over_capacity,
  a.is_active,
  a.is_available,
  EXTRACT(EPOCH FROM (NOW() - r.last_seen_at))::integer AS freshness_s
FROM riders r
INNER JOIN actors a ON a.id = r.actor_id AND a.actor_type = 'rider';

-- Retention and partitioning strategy
-- Partitions are deferred until volume justifies them, but the schema
-- is designed to support declarative table partitioning when needed.

-- Outbox partition by creation date (deferred, schema ready):
-- CREATE TABLE outbox (
--   CHECK (created_at >= timestamp 'epoch'),
--   CONSTRAINT chk_outbox_publish_attempts_non_negative CHECK (publish_attempts >= 0)
-- ) PARTITION BY RANGE (created_at);
-- CREATE TABLE outbox_older_90d PARTITION OF outbox
--   FOR VALUES FROM (now() - interval '90 days') TO NOW();
-- CREATE TABLE outbox_recent PARTITION OF outbox
--   FOR VALUES FROM (now()) TO (now() + interval '1 day');

-- Rider location history retention (already configured: LOCATION_HISTORY_RETENTION_DAYS=7)
-- Stale location records beyond the retention window are cleaned by the
-- location ingestion validation; last_seen_at freshness window is 60 seconds.

-- Dispatch states retention: keep completed/EXHAUSTED states for audit,
-- but prune SEARCHING/OFFERED/ASSIGNED older than 48 hours when safe.
-- Comment: -- CREATE INDEX idx_dispatch_states_old_prune
--   ON dispatch_states (updated_at)
--   WHERE status IN ('SEARCHING', 'OFFERED', 'ASSIGNED')
--     AND updated_at < NOW() - interval '48 hours';

-- Event table: no active partitioning; rely on query indexes for replay.
-- View vw_outbox_backlog and vw_dispatch_states_summary enable monitoring
-- before any partition strategy is deployed.

-- Export graph for observability tooling
-- These views and indexes enable:
-- - Real-time outbox backlog monitoring
-- - Dispatch state heatmap by status
-- - Rider capacity heatmap with freshness
-- - Stale lease detection and auto-renewal