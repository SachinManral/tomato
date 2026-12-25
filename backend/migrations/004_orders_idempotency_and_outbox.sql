-- 004_orders_idempotency_and_outbox.sql
-- Phase 3: Order lifecycle, idempotency, and transactional outbox.

CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES actors (id) ON DELETE RESTRICT,
  restaurant_id UUID NOT NULL REFERENCES restaurants (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PLACED',
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  total_minor INTEGER NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  delivery_latitude DOUBLE PRECISION NOT NULL,
  delivery_longitude DOUBLE PRECISION NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_orders_status_valid CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  CONSTRAINT chk_orders_payment_status_valid CHECK (payment_status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  CONSTRAINT chk_currency_valid CHECK (currency ~ '^[A-Z]{3}$')
);

CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items (id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  name_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL REFERENCES actors (id) ON DELETE RESTRICT,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status INTEGER NOT NULL,
  response_json JSONB NOT NULL,
  associated_order_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (actor_id, operation, idempotency_key)
);

CREATE TABLE order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES actors (id) ON DELETE RESTRICT,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  event_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB
);

CREATE TABLE outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES orders (id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

-- Partial unique index: only one unpublished outbox event per order
CREATE UNIQUE INDEX idx_outbox_unpublished_per_order ON outbox (aggregate_id) WHERE published_at IS NULL;

-- Indexes for performance
CREATE INDEX idx_orders_customer ON orders (customer_id);
CREATE INDEX idx_orders_restaurant ON orders (restaurant_id);
CREATE INDEX idx_orders_status ON orders (status);
CREATE INDEX idx_orders_created ON orders (created_at);
CREATE INDEX idx_order_items_order ON order_items (order_id);
CREATE INDEX idx_order_items_menu ON order_items (menu_item_id);
CREATE INDEX idx_idempotency_keys_hash ON idempotency_keys (request_hash);
CREATE INDEX idx_order_events_order ON order_events (order_id);
CREATE INDEX idx_outbox_aggregate ON outbox (aggregate_type, aggregate_id);
CREATE INDEX idx_outbox_published ON outbox (published_at);

-- Commentary
-- Orders use integer minor currency units (e.g. paise/cents) — never store money as floating-point.
-- All durable writes for order creation (order row, items, idempotency key, event, outbox) must occur in one PostgreSQL transaction.
-- The unique constraint on (actor_id, operation, idempotency_key) enforces idempotency at the database level.
-- Order events are append-only; the outbox tracks publication status for reliable fanout.