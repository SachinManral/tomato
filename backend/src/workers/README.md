# Worker processes

Keep worker entry points separate from HTTP route handlers. Planned consumers:

- `dispatch`: process READY-order jobs.
- `offer-expiry`: expire stale offers and schedule the next candidate.
- `outbox-publisher`: publish committed domain events.

Every job is at-least-once and must be idempotent. Queue state is not the source of truth; re-read PostgreSQL before every state mutation.
