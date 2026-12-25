-- 003_rider_initial_locations.sql
-- Phase 2 evaluator provisioning stores the supplied initial rider coordinates.

ALTER TABLE riders
  ADD COLUMN location geography(Point, 4326);

CREATE INDEX idx_riders_location_gist
  ON riders USING GIST (location)
  WHERE location IS NOT NULL;
