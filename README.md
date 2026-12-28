# Tomato Live

Tomato Live is a single-city food-ordering, asynchronous dispatch and rider-operations platform. The repository contains independently installable `backend/` and `frontend/` applications. Backend phases 0–6 are implemented on `main`, including payment verification, rider presence, queue-driven dispatch and concurrency protections. Tracking SSE, grounded ETA, AI support and complete Phase 7 performance validation remain outstanding.

> **Current status (28 December 2026):** The multi-route operations frontend is merged on `main` (PR [#22](https://github.com/SachinManral/tomato/pull/22)). Follow-on full-stack work is on `feat/full-operations-ui-3d-backend-integration`: public restaurant/menu catalogue reads, idempotent customer order creation, authorized order actions, rider offer acceptance, opt-in location sharing and a procedural WebGL city. This follow-on branch is pending CI/PR review. The backend still has no normal login/token issuance, general order list, rider roster, dispatch queue telemetry, tracking SSE/ETA or support endpoint. Latest main CI [run #52267394454](https://github.com/SachinManral/tomato/actions/runs/52267394454) passed backend formatting, lint, typecheck, unit/integration tests, migration execution and build, plus frontend typecheck/build. Phase 7 is still not verified as a performance milestone: migration 009 applies successfully, but the dispatch simulator still needs repair and reproducible benchmark acceptance evidence.

## Product goals

- Dispatch a READY order to the nearest eligible rider asynchronously.
- Enforce one active rider assignment per order and rider carrying capacity under concurrency.
- Accept or expire offers within 30 seconds, then try the next candidate.
- Ingest rider GPS pings every five seconds and mark riders offline after 60 seconds without a ping.
- Stream order/rider updates to customers with a grounded ETA.
- Verify and idempotently process signed payment webhooks before accepting orders.
- Answer support questions from persisted order data through explicit tools, never guessed status.

## Repository layout

```text
tomato-live/
├── backend/                 # Node.js + TypeScript API and workers
│   ├── src/config/          # Environment and infrastructure configuration
│   ├── src/common/          # Shared errors, middleware, utilities
│   ├── src/modules/         # Auth, orders, payments, riders, dispatch, tracking, support, eval
│   ├── src/workers/         # Queue consumers; dispatch is never run in HTTP handlers
│   ├── src/events/          # Domain event contracts
│   ├── openapi/             # OpenAPI source contract
│   └── test/                # Unit and integration test areas
├── frontend/                # Next.js App Router + React + TypeScript
│   ├── src/app/             # App Router routes and root layout
│   ├── src/components/      # Layout, dashboard, order and page components
│   ├── src/lib/             # API client and asset manifest
│   ├── src/types/           # Shared API/domain types
│   └── public/assets/       # Existing food photography and SVG assets
├── infra/                   # Docker Compose and local infrastructure
├── docs/                    # Architecture, API notes, delivery plan
├── tools/                   # Load/simulation tooling
├── AGENTS.md                # Instructions for coding agents and contributors
├── MEMORY.md                # Current project facts and progress
├── DECISIONS.md             # Architecture decision log
└── WORKFLOWS.md             # Repeatable development and release workflows
```

## Technology stack

| Layer | Implemented choice | Current role |
|---|---|---|
| Backend | Node.js 22, TypeScript, Fastify 5 | API foundation and modular backend |
| Persistence | PostgreSQL 16 + PostGIS 3.4 | Durable state and spatial data foundation |
| Queue/cache | Redis 7 + BullMQ 6 | Async dispatch and offer-expiry queues; PostgreSQL remains the durable source of truth |
| Realtime | Server-Sent Events (SSE) | Selected tracking transport; endpoint is not implemented yet |
| API docs | OpenAPI 3.1 + Swagger UI | Starter contract at `backend/openapi/openapi.yaml`; implementation is still pending |
| Frontend | Next.js 15, React 19, TypeScript | Multi-route operations workspace with catalogue/order flows, rider tools, system readiness and a procedural WebGL city |
| Motion / visualization | CSS motion and procedural WebGL 1 city | 3D city and route markers are illustrative; there is no live map or GPS feed |
| Tests | Vitest, Fastify inject, PostgreSQL/PostGIS and Redis CI services | Unit/API/integration verification |

Dependency versions and security advisories are reviewed through the package manifests, lockfiles, CI and `docs/DEPENDENCY-SECURITY.md`.

## Quick start

### Prerequisites

- Node.js 22+
- npm 10+
- Docker Desktop / Docker Engine with Docker Compose v2+

### 1. Start infrastructure

```bash
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps
```

This starts PostgreSQL 16 with PostGIS 3.4 (`localhost:5432`) and Redis 7 (`localhost:6379`) using local-development-only credentials. CI uses the same service versions and independent CI-only credentials.

### 2. Backend setup and commands

```bash
cd backend
cp .env.example .env
npm ci
```

Available backend scripts:

- `npm run dev` — start API in watch mode (`tsx watch src/server.ts`)
- `npm run build` — compile TypeScript (`src/` only) to `dist/`
- `npm start` — run production build (`node dist/server.js`)
- `npm run typecheck` — strict TypeScript check across `src/` and `test/`
- `npm run lint` — ESLint check across `src/` and `test/`
- `npm run format:check` / `npm run format` — Prettier formatting check / write
- `npm test` — run unit and Fastify API tests (`vitest run`)
- `npm run test:watch` — run Vitest in watch mode
- `npm run test:coverage` — run unit/API tests with V8 coverage
- `npm run test:integration` — run PostgreSQL/PostGIS & Redis integration tests (requires running services)
- `npm run db:migrate` — apply pending SQL migrations (`backend/migrations/`) with advisory locking
- `npm run db:migrate:status` — inspect applied, pending, and checksum-verified migrations
- `npm run db:migrate:verify` — fail if any migrations are pending or have checksum mismatches
- `ALLOW_DEV_DB_RESET=true npm run db:reset:dev` — reset isolated local dev/test database (blocked in production)

### Health and readiness endpoints

- `GET /health` — process liveness (`200 { "status": "ok", "service": "tomato-live-api" }`); does not depend on external services.
- `GET /ready` — dependency readiness (`200 { "status": "ready", "dependencies": { "postgres": "ok", "redis": "ok" } }` or `503` when PostgreSQL or Redis is unavailable).
- `GET /docs` — Swagger UI for the OpenAPI contract.

### Troubleshooting

- **Environment validation error on startup:** Ensure `backend/.env` exists with valid `DATABASE_URL` (`postgresql://...`), `REDIS_URL` (`redis://...`), `JWT_SECRET` (32+ chars), and `PAYMENT_WEBHOOK_SECRET` (16+ chars). In `NODE_ENV=production`, placeholder secrets are rejected.
- **Evaluator provisioning:** Keep `EVAL_ENABLED=false` by default. Production startup also requires `EVAL_ALLOWED_IPS` (comma-separated exact IPv4/IPv6 addresses) when enabling it. `JWT_TOKEN_TTL_SECONDS` defaults to 3600; production `JWT_SECRET` must have at least 43 characters of secret material. JWT secret rotation invalidates outstanding tokens signed by the previous secret.
- **`/ready` returns `503`:** Confirm Docker Desktop/Engine is running and `docker compose -f infra/docker-compose.yml ps` shows `postgres` and `redis` as `healthy`.
- **`npm ci` fails:** Ensure Node.js 22+ is active (`node -v`) and `backend/package-lock.json` is present.

### Frontend

```bash
cd frontend
npm ci
npm run dev
```

## Required API contract

The following paths and test hooks must remain exact. See [`docs/API-CONTRACT.md`](docs/API-CONTRACT.md) and [`backend/openapi/openapi.yaml`](backend/openapi/openapi.yaml).

- `POST /api/orders` with `Idempotency-Key`
- `POST /api/orders/:id/status`
- `POST /api/riders/:id/location`
- `POST /api/riders/:id/offers/:offerId/accept`
- `GET /api/orders/:id`
- `GET /api/orders/:id/track` (SSE)
- `POST /api/eval/actors` (only enabled with `EVAL_ENABLED=true`)
- `GET /api/riders/:id/offers`
- `POST /api/payments/webhook`
- `POST /api/support/ask`

Order responses must include `id`, `status`, and `total`. The payment webhook signing key is supplied through the `PAYMENT_WEBHOOK_SECRET` environment variable. Store its value only in deployment secrets; never commit it to the repository.

## Development order

1. Confirm data model, state machine, security boundaries and API schema.
2. Implement auth, persistence and order creation/idempotency.
3. Implement payment signature verification and webhook idempotency.
4. Implement location ingestion, rider presence and capacity state.
5. Implement queue-driven dispatch with transactional offer reservation and timeout progression.
6. Add race-focused integration tests and the 100-rider / 300-order load simulation.
7. Add SSE, ETA estimation and tool-grounded support.
8. Complete Phase 7 repair and performance validation; do not use the current simulator output as benchmark evidence.
9. Implement authenticated SSE tracking/ETA (Phase 8), then tool-grounded support (Phase 9).
10. Incrementally connect the existing frontend to newly registered backend endpoints; add browser visual/runtime tests.
11. Deploy, run the evaluation hooks in an isolated environment and document measured results.

See [`WORKFLOWS.md`](WORKFLOWS.md), [`docs/ROADMAP.md`](docs/ROADMAP.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Security notes

- Do not commit `.env`, credentials, signing keys, generated actor tokens, database dumps or production data.
- The requested evaluation webhook secret belongs only in the evaluator's deployment environment. The `.env.example` value is an explicit local/evaluation placeholder, not a production secret.
- `EVAL_ENABLED` defaults to `false`; production enablement requires `EVAL_ALLOWED_IPS` and Redis-backed route limiting. The route is intended only for a dedicated evaluation deployment.
- `TRUST_REQUEST_ID_HEADER` defaults to `false` so untrusted clients cannot spoof internal correlation IDs.
- See [`docs/DEPENDENCY-SECURITY.md`](docs/DEPENDENCY-SECURITY.md) for current backend `npm audit` results and remaining frontend findings.
- Use constant-time signature comparison and enforce a timestamp tolerance for payment webhook signatures.
- Authenticated routes must enforce role and resource ownership, not just token validity.

## Feature status

| Area | Status |
|---|---|
| Monorepo structure, engineering guidance and CI | Verified |
| Backend foundation and stabilization (Phases 0 / 0.1) | Verified |
| PostgreSQL/PostGIS migration infrastructure and core schema (Phase 1) | Verified |
| JWT authentication, roles and evaluator actors (Phase 2) | Verified; CI run [#31](https://github.com/SachinManral/tomato/actions/runs/51792649599) |
| Order lifecycle, trusted pricing and idempotency (Phase 3) | Verified on `main`; covered by current full CI |
| Signed payment webhook, replay ledger and payment gate (Phase 4) | Verified on `main`; covered by current full CI |
| Rider location ingestion and presence (Phase 5) | Verified on `main` (PR [#17](https://github.com/SachinManral/tomato/pull/17) merged) |
| PostGIS eligible-rider candidate query | Verified on `main`; performance benchmark documented |
| Pending rider-offer storage and read API | Verified on `main` |
| Capacity reservation, offer expiry progression and async dispatch (Phase 6) | Verified on `main`; race suite passes with three regression fixes: late-accept 409 OFFER_EXPIRED, deterministic rider selection under cancellation-acceptance concurrency, and idempotent DELIVERED replay |
| SSE tracking and ETA | Planned; endpoint is not currently registered |
| AI support endpoint and tools | Not implemented; no support route is currently registered |
| Frontend dashboard | Editorial multi-route workspace; live catalogue reads, idempotent order creation, order lookup/actions, rider offers/GPS and illustrative WebGL city; auth token issuance, queue telemetry and SSE remain unavailable |
| Dispatch load simulator | Prototype only; current implementation has known correctness defects and is not valid benchmark evidence |
| OpenAPI | Order, payment, auth/evaluator and rider location/offers contracts documented; tracking/support remain planned |

## Current frontend limitations

The frontend only calls routes currently registered by the backend. There is no general order-list, rider-roster, dispatch-queue, live tracking SSE, ETA or AI support endpoint. Standard user login/registration is also not implemented; development connection settings accept an existing actor ID and bearer token in memory only. The city graphic is a labelled illustrative SVG, not live GPS and not a WebGL scene. Do not present example locations, food photography or status illustrations as actual order/rider records.

## Reference direction

The visual direction prioritizes operational clarity: map and dispatch data remain primary, while 3D is optional and progressively loaded. Any external design references inform visual quality only; source code and assets must not be copied.
## Backend-first delivery and Agile process

Development is backend-first. Follow the phased implementation scope and release gates in [docs/ROADMAP.md](docs/ROADMAP.md), and the iteration process, Definition of Ready/Done, testing policy and security/performance checklists in [docs/AGILE-METHODOLOGY.md](docs/AGILE-METHODOLOGY.md). A phase is complete only after its exit criteria have been demonstrated by tests and recorded evidence.
