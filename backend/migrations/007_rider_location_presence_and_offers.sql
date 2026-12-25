-- 007_rider_location_presence_and_offers.sql
-- Phase 5: durable rider freshness and the pending-offer read contract.

ALTER TABLE riders
  ADD COLUMN last_seen_at TIMESTAMPTZ,
  ADD COLUMN location_recorded_at TIMESTAMPTZ,
  ADD COLUMN heading_degrees DOUBLE PRECISION,
  ADD COLUMN speed_mps DOUBLE PRECISION;

ALTER TABLE riders
  ADD CONSTRAINT chk_riders_heading_range
    CHECK (heading_degrees IS NULL OR (heading_degrees >= 0 AND heading_degrees < 360)),
  ADD CONSTRAINT chk_riders_speed_non_negative
    CHECK (speed_mps IS NULL OR speed_mps >= 0);

CREATE INDEX idx_riders_presence_freshness
  ON riders (last_seen_at DESC, actor_id)
  WHERE is_active = TRUE AND is_available = TRUE AND location IS NOT NULL;

CREATE TABLE rider_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  rider_actor_id UUID NOT NULL REFERENCES riders (actor_id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  CONSTRAINT chk_rider_offer_expiry_after_creation CHECK (expires_at > created_at)
);

-- Only one pending offer may exist for an order. Expiry is still checked
-- against expires_at by readers/acceptors; the worker will persist EXPIRED.
CREATE UNIQUE INDEX uq_rider_offers_order_pending
  ON rider_offers (order_id)
  WHERE status = 'PENDING';

CREATE INDEX idx_rider_offers_rider_pending
  ON rider_offers (rider_actor_id, expires_at, created_at)
  WHERE status = 'PENDING';
