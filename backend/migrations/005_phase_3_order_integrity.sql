-- 005_phase_3_order_integrity.sql
-- Phase 3 corrective migration. Keep prior migrations immutable.
DROP INDEX IF EXISTS idx_outbox_unpublished_per_order;

ALTER TABLE orders
  ADD COLUMN delivery_address JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE orders
  ADD COLUMN customer_actor_type TEXT NOT NULL DEFAULT 'customer';

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_customer_actor_type CHECK (customer_actor_type = 'customer');

ALTER TABLE orders
  ADD CONSTRAINT fk_orders_customer_actor_type
  FOREIGN KEY (customer_id, customer_actor_type)
  REFERENCES actors (id, actor_type) ON DELETE RESTRICT;

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_delivery_latitude
  CHECK (delivery_latitude >= -90 AND delivery_latitude <= 90);

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_delivery_longitude
  CHECK (delivery_longitude >= -180 AND delivery_longitude <= 180);

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_version_positive CHECK (version > 0);

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_total_non_negative CHECK (total_minor >= 0);

ALTER TABLE order_items
  ADD CONSTRAINT chk_order_items_quantity_bounded CHECK (quantity BETWEEN 1 AND 100);

ALTER TABLE idempotency_keys
  ADD CONSTRAINT fk_idempotency_keys_associated_order
  FOREIGN KEY (associated_order_id) REFERENCES orders (id) ON DELETE RESTRICT;

-- Non-unique: multiple pending events for one aggregate are valid.
CREATE INDEX idx_outbox_pending_created
  ON outbox (created_at, id) WHERE published_at IS NULL;
