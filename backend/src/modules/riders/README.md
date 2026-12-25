# Riders module

Own rider profile/capacity, latest location and offers API. Location pings arrive about every five seconds. Use PostGIS for nearby candidate lookup; use Redis as a presence/cache accelerator only. Treat `last_seen_at` older than 60 seconds as offline during eligibility checks.
