# Tomato Live

A full-stack starter for a food-order dispatch and live-tracking platform. The repository is intentionally split into independently deployable `backend/` and `frontend/` applications. The first development milestone is to make the backend contract correct; the frontend is a polished operational shell and can evolve independently.

> **Starter status:** this is a structured project template, not a completed dispatch implementation. Core modules, API contracts, infrastructure, and engineering guidance are scaffolded. Features listed as planned are not represented as working functionality.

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
│   ├── src/app/             # Routes and layouts
│   ├── src/components/      # Shell, 3D, tracking and reusable UI
│   ├── src/features/        # Feature-owned components and state
│   └── public/              # Optimized GLB and texture assets
├── infra/                   # Docker Compose and local infrastructure
├── docs/                    # Architecture, API notes, delivery plan
├── tools/                   # Load/simulation tooling
├── AGENTS.md                # Instructions for coding agents and contributors
├── MEMORY.md                # Current project facts and progress
├── DECISIONS.md             # Architecture decision log
└── WORKFLOWS.md             # Repeatable development and release workflows
```

## Proposed stack

| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js 22, TypeScript, Fastify | Fast HTTP, schema-first validation, clean plugin/module boundaries |
| Persistence | PostgreSQL + PostGIS | Transactional order/offer invariants and spatial rider queries |
| Queue/cache | Redis + BullMQ | Durable asynchronous dispatch, delayed offer expiry, rate limiting, ephemeral presence |
| Realtime | Server-Sent Events (SSE) | Simple one-way order tracking stream, reconnect-friendly |
| API docs | OpenAPI 3.1 + Swagger UI at `/docs` | Explicit, testable API contract |
| Frontend | Next.js App Router, React, TypeScript, Tailwind CSS | Separate deployable product UI |
| Motion / 3D | GSAP, Three.js / React Three Fiber, Drei (progressive enhancement) | Subtle premium motion and optional city/route visualisation |
| Tests | Vitest, Fastify inject, Testcontainers (as needed), Playwright | Unit, API, concurrency and browser coverage |

Versions should be pinned and reviewed during the first implementation milestone. This template avoids fabricated lockfiles; run the package manager to generate them after dependency review.

## Quick start (Phase 0 backend foundation)

### Prerequisites

- Node.js 22+
- npm 10+
- Docker Desktop / Docker Engine with Docker Compose v2+

### 1. Start infrastructure

```bash
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps
```

This starts PostgreSQL 16 with PostGIS 3.4 (`localhost:5432`) and Redis 7 (`localhost:6379`) using local-development-only credentials.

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

Order responses must include `id`, `status`, and `total`. The payment webhook secret used by the evaluation environment is documented as an environment variable in `.env.example`; never commit a real production secret.

## Development order

1. Confirm data model, state machine, security boundaries and API schema.
2. Implement auth, persistence and order creation/idempotency.
3. Implement payment signature verification and webhook idempotency.
4. Implement location ingestion, rider presence and capacity state.
5. Implement queue-driven dispatch with transactional offer reservation and timeout progression.
6. Add race-focused integration tests and the 100-rider / 300-order load simulation.
7. Add SSE, ETA estimation and tool-grounded support.
8. Build the dashboard shell, tracking view and restrained 3D route visualisation.
9. Deploy, run the evaluation hooks in an isolated environment and document measured results.

See [`WORKFLOWS.md`](WORKFLOWS.md), [`docs/ROADMAP.md`](docs/ROADMAP.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Security notes

- Do not commit `.env`, credentials, signing keys, generated actor tokens, database dumps or production data.
- The requested evaluation webhook secret belongs only in the evaluator's deployment environment. The `.env.example` value is an explicit local/evaluation placeholder, not a production secret.
- `EVAL_ENABLED` must default to `false` and be enabled only in the isolated evaluation deployment.
- `TRUST_REQUEST_ID_HEADER` defaults to `false` so untrusted clients cannot spoof internal correlation IDs.
- See [`docs/DEPENDENCY-SECURITY.md`](docs/DEPENDENCY-SECURITY.md) for current `npm audit` triage and planned major-version upgrades.
- Use constant-time signature comparison and enforce a timestamp tolerance for payment webhook signatures.
- Authenticated routes must enforce role and resource ownership, not just token validity.

## Feature status

| Area | Status |
|---|---|
| Monorepo structure and project guidance | Scaffolded |
| Backend Phase 0 foundation (env, Fastify, logging, errors, DB/Redis lifecycle, CI, unit/API tests) | Implemented |
| Backend domain modules (auth, orders, payments, riders, dispatch, SSE, AI support) | Planned; not implemented yet |
| OpenAPI contract | Starter contract included; validate/update during implementation |
| PostgreSQL/PostGIS + Redis local services | Compose config validated; requires running Docker daemon |
| Async dispatch and race safety | Not implemented yet |
| Payments webhook | Contract and security requirements documented; not implemented yet |
| SSE tracking and ETA | Contract documented; not implemented yet |
| AI support tools | Tool boundary documented; not implemented yet |
| Frontend dashboard | Design direction and structure prepared; not implemented yet |
| Load simulator | Planned; script placeholder included |
| CI | Starter workflow included; activate as implementation lands |

## AI usage log

Maintain a dated, factual log here. Record tool name, task, files affected, and what was manually verified. Do not claim generated code was tested unless the exact test command was run and passed.

| Date | Tool | Task | Verification |
|---|---|---|---|
| 2026-12-25 | ChatGPT | Created initial project structure, contracts and development docs from the supplied brief and workflow PDF | ZIP contents and YAML/JSON structure to be checked before handoff; application behavior not implemented |

## Reference direction

The supplied Premium Website Workflow PDF (pages 1–8) recommends visual research, a deliberate stack, generating/compressing 3D assets, building structure before motion/polish, reusing a few strong components, and adding only the backend the product needs. Tomato Live applies those principles to a product dashboard: map and operational data remain primary; 3D is optional and progressively loaded.

The referenced `alagappan567` GitHub profile includes public projects such as `cafe-3d-scroll`, `travel-agency`, and `fanta`. The inspiration is limited to polished visual craft, scroll/motion quality and immersive presentation patterns; no source code or assets are copied.


## Backend-first delivery and Agile process

Development is backend-first. Follow the phased implementation scope and release gates in [docs/ROADMAP.md](docs/ROADMAP.md), and the iteration process, Definition of Ready/Done, testing policy and security/performance checklists in [docs/AGILE-METHODOLOGY.md](docs/AGILE-METHODOLOGY.md). The repository is a scaffold until the corresponding phase exit criteria have been demonstrated by tests and recorded evidence.
