-- 002_core_actors_restaurants_riders_catalog.sql
-- Phase 1B.1: Core domain tables for actors, restaurants, riders, and catalog menu items.
-- Uses unqualified table names so migrations execute inside the runner's configured schema.

CREATE TABLE actors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL CONSTRAINT chk_actors_actor_type CHECK (
    actor_type IN ('customer', 'restaurant', 'rider', 'admin')
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite unique key enables profile tables to enforce actor_type via foreign key.
  CONSTRAINT uq_actors_id_type UNIQUE (id, actor_type)
);

CREATE INDEX idx_actors_type_active ON actors (actor_type, is_active);

CREATE TABLE restaurants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL UNIQUE,
  actor_type TEXT NOT NULL DEFAULT 'restaurant' CONSTRAINT chk_restaurants_actor_type CHECK (
    actor_type = 'restaurant'
  ),
  name TEXT NOT NULL CONSTRAINT chk_restaurants_name_not_blank CHECK (btrim(name) <> ''),
  address_line1 TEXT NOT NULL CONSTRAINT chk_restaurants_address_not_blank CHECK (
    btrim(address_line1) <> ''
  ),
  address_line2 TEXT,
  city TEXT NOT NULL CONSTRAINT chk_restaurants_city_not_blank CHECK (btrim(city) <> ''),
  postal_code TEXT,
  lat DOUBLE PRECISION NOT NULL CONSTRAINT chk_restaurants_lat_range CHECK (
    lat >= -90 AND lat <= 90
  ),
  lng DOUBLE PRECISION NOT NULL CONSTRAINT chk_restaurants_lng_range CHECK (
    lng >= -180 AND lng <= 180
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_restaurants_actor FOREIGN KEY (actor_id, actor_type)
    REFERENCES actors (id, actor_type) ON DELETE RESTRICT
);

CREATE INDEX idx_restaurants_active ON restaurants (is_active) WHERE is_active = TRUE;

CREATE TABLE riders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL UNIQUE,
  actor_type TEXT NOT NULL DEFAULT 'rider' CONSTRAINT chk_riders_actor_type CHECK (
    actor_type = 'rider'
  ),
  capacity INTEGER NOT NULL CONSTRAINT chk_riders_capacity_positive CHECK (capacity > 0),
  active_load INTEGER NOT NULL DEFAULT 0 CONSTRAINT chk_riders_active_load_non_negative CHECK (
    active_load >= 0
  ),
  reserved_load INTEGER NOT NULL DEFAULT 0 CONSTRAINT chk_riders_reserved_load_non_negative CHECK (
    reserved_load >= 0
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Core dispatch capacity invariant enforced at the database boundary.
  CONSTRAINT chk_riders_load_within_capacity CHECK (active_load + reserved_load <= capacity),
  CONSTRAINT fk_riders_actor FOREIGN KEY (actor_id, actor_type)
    REFERENCES actors (id, actor_type) ON DELETE RESTRICT
);

CREATE INDEX idx_riders_active_available ON riders (is_active, is_available)
  WHERE is_active = TRUE AND is_available = TRUE;

CREATE TABLE menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL CONSTRAINT fk_menu_items_restaurant
    REFERENCES restaurants (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CONSTRAINT chk_menu_items_name_not_blank CHECK (btrim(name) <> ''),
  description TEXT,
  -- Integer minor currency units (e.g. paise/cents); never store money as floating-point.
  price_minor INTEGER NOT NULL CONSTRAINT chk_menu_items_price_non_negative CHECK (
    price_minor >= 0
  ),
  currency CHAR(3) NOT NULL CONSTRAINT chk_menu_items_currency_iso CHECK (
    currency ~ '^[A-Z]{3}$'
  ),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_menu_items_restaurant_available ON menu_items (restaurant_id, is_available);
