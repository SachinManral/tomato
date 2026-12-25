-- 006_payment_webhook_ledger.sql
-- Phase 4: replay-safe mock payment webhook processing.

CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders (id) ON DELETE RESTRICT,
  provider TEXT NOT NULL DEFAULT 'mock' CHECK (provider = 'mock'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE payment_webhook_events (
  provider_event_id TEXT PRIMARY KEY
    CHECK (length(provider_event_id) BETWEEN 1 AND 128),
  payment_id UUID NOT NULL REFERENCES payments (id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('payment.succeeded', 'payment.failed')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  payload_hash CHAR(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_payment_webhook_events_payment
  ON payment_webhook_events (payment_id, received_at);

-- One payment summary per order. Every unique provider event is retained
-- separately so retries are safe and the payment state remains auditable.
