# AGENTS.md — project-wide engineering instructions

## Mission
Build Tomato Live as a reliable, measurable order-dispatch and live-tracking system. Backend correctness, concurrency safety, security and API compatibility outrank visual polish.

## Non-negotiable rules

1. Keep `backend/` and `frontend/` separately installable and deployable. Do not move backend business logic into Next.js route handlers.
2. Keep all required route paths, methods, header names, test-hook response shapes and offer field names exactly as specified in the brief. Do not rename test hooks.
3. Dispatch must be queue-driven. Never perform rider search/assignment in the `POST /api/orders` or status HTTP request.
4. Enforce assignment and rider-capacity invariants transactionally. A process-local mutex is not sufficient.
5. Treat every inbound payload as untrusted. Validate params, headers, query and body at the edge.
6. Use a single documented error response shape and stable machine-readable error codes.
7. Never invent order state, rider location, ETA or delay explanation in support responses. Read authoritative records through named tools.
8. Never commit secrets, local `.env`, generated actor tokens, logs containing PII, database dumps, build output or dependency directories.
9. Add/update tests with every behavior change. Race conditions require integration tests against the actual database/locking strategy.
10. Do not claim a feature is complete until it runs and has evidence in the test log.

## Backend conventions

- TypeScript strict mode; prefer explicit types at module boundaries.
- Organize by domain module: `auth`, `orders`, `payments`, `riders`, `dispatch`, `tracking`, `support`, `eval`.
- Keep HTTP handlers thin: parse/validate → authorize → invoke application service → map response.
- Put domain rules in services/policies, not route handlers or ORM hooks.
- Use PostgreSQL transactions for durable state changes. Make Redis/queue updates recoverable through an outbox or equivalent pattern.
- Persist idempotency keys with a unique constraint and bind them to the authenticated actor and request hash.
- Use PostGIS geography queries or a documented equivalent for nearest eligible riders. Exclude stale locations.
- Model rider capacity as occupied slots or active assigned orders; reserve capacity atomically during offer creation/acceptance.
- Offer expiry must be based on server time and a durable `expires_at`; late acceptance must fail even if the delayed queue job is late.
- Payment webhooks: verify HMAC against the exact raw request body, validate timestamp tolerance, compare signatures in constant time, and deduplicate by event ID.
- SSE: authenticate the stream, authorize access to the order, send heartbeats, support reconnect via event IDs, and avoid leaking another customer's data.
- Use structured logs with correlation/request IDs. Never log bearer tokens, webhook signatures or full payment payloads.

## Frontend conventions

- Next.js App Router + TypeScript. Keep API clients typed and isolated in `src/lib`.
- Keep route entry points in `src/app/` thin. Current domain/presentation components are organized under `src/components/layout/`, `dashboard/`, `orders/`, `pages/` and `providers/`; keep them focused and reusable. Put shared request/types/assets in `src/lib/` and `src/types/`. Do not add a parallel `src/features/` architecture unless there is a clear module boundary and an implemented consumer.
- Make operational states readable at a glance: queue, rider availability, offer countdown, order stage, ETA and connection state.
- Use accessible contrast, keyboard navigation, semantic controls and reduced-motion support.
- The current city visualization is an illustrative inline SVG; it is not a live map or WebGL 3D. Any future WebGL work remains progressive enhancement: lazy-load it, cap device pixel ratio, pause when off-screen, and provide a static fallback. Never block core operations on WebGL.
- Use restrained motion. Do not animate every card or obscure dense operational information.
- Never fabricate orders, rider identities, locations, queue counts, ETAs or telemetry to fill unavailable backend endpoints. Label illustrative/demo visuals explicitly.
- Keep bearer tokens in in-memory application state only; never write tokens to local storage, query strings or logs.
- Keep GLB assets optimized and documented; do not commit source-sized uncompressed assets unnecessarily.
- **Design tokens**: All new UI components must reference the centralized CSS custom properties defined in `src/app/globals.css`: `--color-background`, `--color-background-secondary`, `--color-primary`, `--color-accent`, `--color-text-primary`, `--color-text-secondary`, `--color-border`, `--color-surface`, and `--color-surface-alt`. Typography must use the specified font family scale (Bebas Neue display, Cormorant Garamond editorial, DM Sans body, DM Mono monospace). Color tokens must not be hardcoded as hex values in component styles; instead, use the semantic variable names. Shared primitives may live under `src/components/ui/`; the existing application also has focused domain components under `src/components/`. Prefer the current components and tokens rather than creating a second styling system.
- When creating new pages or components, consult the design system in `DECISIONS.md` and `MEMORY.md` to ensure visual consistency and token compliance.

## Changes and verification

Before implementation: read `MEMORY.md`, `DECISIONS.md`, `WORKFLOWS.md` and the relevant module docs.
After implementation: update those docs when architecture, current behavior or workflow changes; add tests; run lint, typecheck and relevant test suites; record exact output in the PR/commit notes.

## Definition of done

- Contract preserved and OpenAPI matches actual behavior.
- Authorization and validation covered by tests.
- Success, failure, replay and concurrency paths tested where relevant.
- Migrations and rollback/forward strategy documented.
- Observability and failure recovery considered.
- No secrets or generated artifacts in the diff.
- README and feature status accurately reflect implementation.
