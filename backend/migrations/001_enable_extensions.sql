-- 001_enable_extensions.sql
-- Coordinate Reference System convention: WGS 84 (SRID 4326) with PostGIS GEOGRAPHY(Point, 4326).
-- Install only the extensions required by Tomato Live.

CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
