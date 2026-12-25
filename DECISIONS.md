# DECISIONS.md — architecture decision log

Record decisions that constrain future implementation. New decisions should include date, status, context, choice, alternatives and consequences.

## D-001 — Modular monorepo with independent apps

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** The project requires a backend-first evaluation but also asks for a separate frontend, with future iterative changes.
- **Choice:** Keep `backend/` and `frontend/` as independently installable/deployable applications in one repository. Share only documented API schemas/contracts, not runtime business logic.
- **Alternatives:** One Next.js full-stack app; separate repositories from day one.
- **Consequences:** Easier local development and coordinated contract changes while preserving separate release paths.

## D-002 — PostgreSQL/PostGIS as durable source of truth

- **Date:** 2026-12-25
- **Status:** Proposed; validate in first implementation milestone
- **Context:** Assignment uniqueness, order state transitions, payment idempotency and rider capacity require transactional invariants. Spatial nearest-rider queries are central.
- **Choice:** PostgreSQL for durable state and PostGIS geography for proximity. Use unique constraints, transactions and row-level locks/advisory locking where justified.
- **Alternatives:** MongoDB with geospatial indexes; Redis-only state; external geo service.
- **Consequences:** Strong transactional boundary and native spatial filtering; requires careful indexing and transaction design.

## D-003 — Redis + BullMQ for asynchronous dispatch

- **Date:** 2026-12-25
- **Status:** Proposed; validate under load
- **Context:** Dispatch cannot run in the order HTTP request and offer expiry must be retried durably.
- **Choice:** Queue dispatch jobs after durable order status changes; schedule offer-timeout jobs; use Redis for ephemeral presence and queue coordination. Publish through an outbox to avoid DB/queue dual-write loss.
- **Alternatives:** In-memory worker queue; PostgreSQL-only job table; managed cloud queue.
- **Consequences:** Operational dependency on Redis; queue is not the source of truth and workers must be idempotent.

## D-004 — SSE for customer order tracking

- **Date:** 2026-12-25
- **Status:** Accepted for initial version
- **Context:** Customer tracking requires server-to-client event streaming; user can use GET stream endpoint.
- **Choice:** `GET /api/orders/:id/track` uses Server-Sent Events. Provide heartbeat, event IDs and reconnect support.
- **Alternatives:** WebSocket; polling.
- **Consequences:** Simpler infrastructure and browser support for one-way events; clients send mutations through normal HTTP APIs.

## D-005 — 3D as progressive enhancement

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** The reference PDF and example GitHub projects favour immersive visuals, but operational dashboard usability and load performance matter more than spectacle.
- **Choice:** Build a clean 2D dashboard/map shell first. Add lazy-loaded 3D city/route visualisation only where it adds context; always provide static fallback and reduced-motion mode.
- **Alternatives:** 3D-first full-screen experience; omit 3D entirely.
- **Consequences:** Visual quality can be improved incrementally without making WebGL a dependency for core tasks.

## D-006 — Exact webhook raw-body verification

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** Evaluation signs the exact string `<t>.<raw body>` using HMAC-SHA256.
- **Choice:** Preserve raw request bytes for the webhook route; parse JSON only after signature verification; enforce timestamp tolerance and constant-time compare; deduplicate event IDs.
- **Alternatives:** Re-serializing parsed JSON before verification.
- **Consequences:** Requires route-specific raw-body handling; prevents canonicalization mismatch and replay acceptance.

## D-007 — Premium vintage editorial visual identity

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** The frontend requires a consistent visual language that is warm, premium, and editorial-inspired, drawing from the Brewhaven reference screenshots while preserving Tomato Live's identity as a food-delivery operations platform.
- **Choice:** Adopt a color palette of cream backgrounds (#FFF9E7), forest green (#1E3932) for primary elements, warm amber (#F3B259) for actions, espresso (#2D170B) for borders, and muted olive (#6B6453) for secondary text. Use 'Bebas Neue' for display headings and 'Cormorant Garamond' for editorial accent, with 'DM Sans' as the system sans-serif and 'DM Mono' for technical identifiers. Build UI components with consistent rounded corners, subtle shadows, and semantic status badges. Preserve all existing functionality and API integrations.
- **Alternatives:** Maintain the existing dark dashboard theme; use a generic neutral SaaS design.
- **Consequences:** All new and modified UI components follow the established design tokens; visual consistency across pages; developers must reference --color-* variables when adding new elements; documentation must be updated to reflect the new token system.

## D-008 — SQL-first PostgreSQL migration runner on `pg`

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** Tomato Live requires deterministic, versioned, tamper-evident PostgreSQL/PostGIS migrations with concurrency locking, transactional safety, and zero ORM lock-in.
- **Choice:** Implement a minimal, SQL-first migration runner (`backend/src/db/`) directly on the existing `pg` driver using numbered `.sql` files, SHA-256 checksum verification, two-integer PostgreSQL advisory locks (`pg_try_advisory_lock(int4, int4)` with bounded polling), a `schema_migrations` tracking table, and forward-only repair.
- **Alternatives:** `node-pg-migrate` (lacks built-in SHA-256 tamper detection and leans toward JS DSLs), external binaries like `flyway`/`goose` (add non-Node toolchain setup on Windows/CI), or adopting an ORM solely for migrations.
- **Consequences:** Zero new runtime dependencies or `npm audit` surface; full control over advisory locking, `lock_timeout`, `statement_timeout`, and `-- migration: no-transaction` support for `CREATE INDEX CONCURRENTLY`; forward-only recovery replaces brittle automatic down-migrations.

## D-009 — Composite actor-type FKs, minor-unit money, and DB capacity checks

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** Phase 1B.1 introduces `actors`, `restaurants`, `riders`, and `menu_items` in `002_core_actors_restaurants_riders_catalog.sql`.
- **Choice:**
  - Enforce `restaurants` and `riders` actor-type matching at the database boundary using `UNIQUE (id, actor_type)` on `actors`, fixed-value `CHECK` constraints on profile `actor_type`, and composite foreign keys (`ON DELETE RESTRICT`).
  - Enforce `capacity > 0`, `active_load >= 0`, `reserved_load >= 0`, and `active_load + reserved_load <= capacity` directly via `CHECK` constraints on `riders`.
  - Represent catalog prices as integer minor currency units (`price_minor >= 0`) with 3-letter uppercase ISO currency codes (`CHAR(3)`).
- **Alternatives:** Trigger-based actor-type validation; floating-point or `NUMERIC` prices without minor-unit convention; `ON DELETE CASCADE`.
- **Consequences:** Zero trigger complexity; impossible to attach a `customer` or `rider` actor to a `restaurants` row; safe monetary arithmetic; operational records are protected from accidental cascade deletion.

## D-010 — Database-backed JWT identity and guarded evaluator provisioning

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** Phase 2 needs reusable role authorization and evaluator-issued tokens that cannot outlive actor deactivation or actor-type changes.
- **Choice:** Pin JWT verification to HS256 and configured issuer/audience; validate each token subject against the active PostgreSQL actor row on every protected request. Enforce ownership through shared policy helpers. Keep evaluator provisioning disabled by default, require an exact IP allowlist in production, apply a Redis-backed route limit, and persist all requested actor/profile rows in one transaction.
- **Alternatives:** Trust signed role claims until token expiry; rely on role checks without owner checks; use a process-local evaluator rate counter; return tokens before database commit.
- **Consequences:** Actor state changes take effect immediately for authentication; production evaluator deployment needs Redis and explicit network configuration; authentication adds one indexed actor lookup per protected request.

## D-011 — Persist evaluator rider seed coordinates as PostGIS geography

- **Date:** 2026-12-25
- **Status:** Accepted
- **Context:** Phase 2 evaluator requests supply a common initial location, but the Phase 1B.1 riders table has no location column.
- **Choice:** Add nullable `riders.location GEOGRAPHY(Point, 4326)` and a partial GiST index in forward-only migration 003. Evaluator provisioning writes the supplied coordinate with longitude-first `ST_MakePoint` ordering.
- **Alternatives:** Drop initial rider locations from evaluator provisioning; store unindexed latitude/longitude columns; add a standalone location history subsystem in Phase 2.
- **Consequences:** Evaluator riders have the requested initial position for future proximity work; the value is not a timestamped live ping and must not be treated as fresh GPS until the location phase adds freshness semantics.
