# MEMORY.md — durable project context

Update this file when a fact is likely to matter across future work sessions. Keep it factual and concise; move historical rationale to `DECISIONS.md`.

## Product

- Product name: Tomato Live.
- Domain: single-city food ordering, dispatch, rider location and customer tracking.
- Scale target: 50,000 orders/day in one city; evaluation simulation includes 100 riders and 300 orders in two minutes.
- Core latency goal: assign a ready order to an eligible nearby rider within seconds.
- Capacity invariant: no rider may carry more active orders than their capacity.
- Offer window: 30 seconds. Location ping interval: 5 seconds. Rider stale/offline threshold: 60 seconds.

## Required external contract

- All endpoint paths in `docs/API-CONTRACT.md` are evaluation-sensitive and must remain exact.
- `POST /api/eval/actors` is guarded by `EVAL_ENABLED` and uses the exact requested JSON response shape.
- `GET /api/riders/:id/offers` returns `{ "offers": [{ "offer_id", "order_id" }] }`.
- Payment webhook uses `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` and event ID deduplication.
- Order JSON contains `id`, `status` and `total`.
- OpenAPI docs are served at `/docs`.

## Architecture direction

- Separate deployable backend and frontend directories.
- Backend is modular TypeScript with HTTP API + async workers.
- PostgreSQL/PostGIS is the durable source of truth; Redis/BullMQ supports queueing, delayed jobs and ephemeral presence.
- Dispatch side effects are initiated from durable domain events/outbox, not in request handlers.
- SSE is the initial live tracking transport.
- Frontend uses Next.js/React/TypeScript; Three.js/React Three Fiber is optional progressive enhancement.

## Visual direction

- Product UI first: clear operational hierarchy, live map and dispatch queue.
- Premium vintage editorial visual identity: warm cream backgrounds (#FFF9E7), forest green (#1E3932) primary elements, warm amber (#F3B259) actions, espresso (#2D170B) borders, muted olive (#6B6453) secondary text.
- Type scale: 'Bebas Neue' display headings, 'Cormorant Garamond' editorial accents, 'DM Sans' system font, 'DM Mono' technical identifiers.
- PDF workflow: reference collection → stack → 2D/3D visuals → structure → motion → polish → reusable components → backend → ship.
- Asset pipeline for any custom 3D: reference/prompt → Tripo or equivalent → Blender cleanup → compressed GLB → lazy-loaded Three.js scene.
- Design tokens: --color-background (#FFF9E7), --color-background-secondary (#F5F0D6), --color-primary (#1E3932), --color-accent (#F3B259), --color-text-primary (#1E3932), --color-text-secondary (#6B6453), --color-border (#2D170B), --color-surface (#FFF9E7), --color-surface-alt (#F5F0D6).
- All UI components in src/components/ui/ follow consistent styling patterns.

## Current state (2026-12-25)

- **Phase 1B.1 baseline verified:** GitHub Actions run [#25](https://github.com/SachinManral/tomato/actions/runs/51773490046) passed migration 001/002 apply and idempotency checks, checksum verification, 10 real PostgreSQL/PostGIS and Redis integration tests, backend checks/build, and frontend typecheck/build. Local Docker Desktop was unavailable during local recovery; native PostgreSQL port 5432 was left untouched.
- **Phase 3 (Order lifecycle and idempotent creation M2):** Implementation verified; order creation API with idempotency key and status machine (PLACED→ACCEPTED→READY→PICKED_UP→DELIVERED/CANCELLED transitions), payment eligibility enforced (SUCCEEDED required for ACCEPTED), order items with name/price snapshots, idempotency keys with database unique constraint `(actor_id, operation, idempotency_key)`, transactional outbox for order events, status transition endpoint with row-level locking and payment gate, and full integration test coverage. GitHub Actions run #31 validated all 16 real PostgreSQL/PostGIS and Redis integration tests, 49 unit tests, migration verification, build, and frontend typecheck/build.

- **Phase 0 & Phase 0.1 stabilization implemented** on branch `fix/phase-0-stabilization`:
  - Strict TypeScript (`tsconfig.json` for `src/`, `tsconfig.typecheck.json` for `src/` + `test/`), ESLint 9 flat config, Prettier, Vitest + V8 coverage, and `backend/package-lock.json`.
  - Centralized Zod environment validation (`src/config/env.ts`) with safe boolean parsing (`EVAL_ENABLED`, `TRUST_REQUEST_ID_HEADER`), URL/protocol checks, production placeholder secret rejection, and no import-time `process.env` side effects.
  - Fastify application factory (`src/app.ts`) separated from `src/server.ts`, with untrusted-by-default `x-request-id` correlation (`TRUST_REQUEST_ID_HEADER=false`), runtime-verified Pino log & query-string redaction (`src/config/logger.ts`), hardened error normalization (`src/common/middleware/error-handler.ts`), `/health` liveness, and `/ready` dependency readiness.
  - PostgreSQL (`src/plugins/postgres.ts`) and Redis (`src/plugins/redis.ts`) pool/client factories with bounded readiness probes, late-rejection-safe timeouts (`src/common/utils/timeout.ts`), independent shutdown cleanup, and partial-startup cleanup (`src/common/utils/lifecycle.ts`).
  - Frontend dependency conflict resolved by removing unused deferred 3D packages (`@react-three/fiber`, `@react-three/drei`, `three`, `@types/three`) and fixing CSS syntax errors in `frontend/src/app/globals.css`; `frontend/` `npm ci`, `typecheck`, and `next build` pass.
  - Dependency security triage documented in `docs/DEPENDENCY-SECURITY.md`.
- **Phase 1A & Phase 1A.1 database migration infrastructure implemented** on branch `fix/phase-1a-migration-stabilization`:
  - SQL-first migration runner on `pg` (`src/db/migrate.ts`, `src/db/migration-loader.ts`, `src/db/migration-status.ts`, `src/db/reset-dev.ts`) using a two-integer advisory lock (`pg_try_advisory_lock(1953459553, 1)`) with bounded polling, SHA-256 checksums, `schema_migrations`, `lock_timeout`/`statement_timeout`, `-- migration: no-transaction` support, and boundary-enforced `resetDevDatabase()` safety.
  - Initial extension migration `backend/migrations/001_enable_extensions.sql` (PostGIS with WGS 84 SRID 4326 convention) and `withTransaction` helper in `src/plugins/postgres.ts`.
  - Unit tests (`test/unit/migrations.test.ts`), integration tests (`test/integration/migrations.test.ts`), and CI migration verification in `.github/workflows/ci.yml`.
- **Remaining limitations:** Orders, payments, live location ingestion, dispatch, SSE and support APIs remain unimplemented. The local Docker engine is unavailable; Phase 2 database/Redis integration verification relies on CI service containers.

## Known open questions to resolve during implementation

- Exact cancellation permissions and cancellation cutoff rules; brief says “with cancellation rules” but does not fully specify them.
- Whether rider capacity is measured by accepted offers or only PICKED_UP orders; choose and document a conservative reservation policy.
- ETA provider strategy (routing API vs distance/speed model) and fallback behavior.
- AI provider/model and allowed tool surface; keep provider replaceable and responses grounded.
