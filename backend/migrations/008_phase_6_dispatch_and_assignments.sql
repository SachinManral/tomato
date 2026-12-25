-- 008_phase_6_dispatch_and_assignments.sql
-- Phase 6: Order assignments, durable dispatch state, and outbox claim-lease columns.

CREATE TABLE order_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  rider_actor_id UUID NOT NULL REFERENCES riders (actor_id) ON DELETE RESTRICT,
  offer_id UUID NOT NULL UNIQUE REFERENCES rider_offers (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CONSTRAINT chk_order_assignments_status CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ
);

-- Enforce at most one active rider assignment per order.
CREATE UNIQUE INDEX uq_order_assignments_order_active
  ON order_assignments (order_id)
  WHERE status = 'ACTIVE';

CREATE INDEX idx_order_assignments_rider_active
  ON order_assignments (rider_actor_id, assigned_at)
  WHERE status = 'ACTIVE';

CREATE TABLE dispatch_states (
  order_id UUID PRIMARY KEY REFERENCES orders (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'SEARCHING'
    CONSTRAINT chk_dispatch_states_status CHECK (
      status IN ('SEARCHING', 'OFFERED', 'ASSIGNED', 'RETRY_WAIT', 'CANCELLED', 'EXHAUSTED')
    ),
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number > 0),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  attempted_rider_ids UUID[] NOT NULL DEFAULT '{}',
  last_candidate_count INTEGER NOT NULL DEFAULT 0 CHECK (last_candidate_count >= 0),
  next_retry_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_dispatch_states_retry
  ON dispatch_states (next_retry_at)
  WHERE status = 'RETRY_WAIT';

ALTER TABLE rider_offers
  ADD COLUMN dispatch_cycle INTEGER NOT NULL DEFAULT 1
    CONSTRAINT chk_rider_offers_dispatch_cycle CHECK (dispatch_cycle > 0);

ALTER TABLE outbox
  ADD COLUMN locked_until TIMESTAMPTZ,
  ADD COLUMN publish_attempts INTEGER NOT NULL DEFAULT 0
    CONSTRAINT chk_outbox_publish_attempts_non_negative CHECK (publish_attempts >= 0),
  ADD COLUMN last_error TEXT;

CREATE INDEX idx_outbox_claimable
  ON outbox (created_at, id)
  WHERE published_at IS NULL;
