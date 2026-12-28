# Tomato Live — backend-first delivery plan

**Status (2026-12-28):** Phases 0–6 are implemented on `main`. Phase 5 was merged in PR #17 and Phase 6 dispatch/concurrency work is present on `main`. Latest main CI [run #52267394454](https://github.com/SachinManral/tomato/actions/runs/52267394454) passed formatting, lint, typecheck, unit/integration tests, migration execution and builds. Phase 7 is not verified as a performance milestone: migration 009 now applies successfully, but the dispatch simulator still requires repair and reproducible benchmark validation. Phase 8 SSE/ETA and Phase 9 support remain planned. Verification evidence is recorded in Section 6.  
**Delivery approach:** Backend-first, incremental, test-driven, security-first.  
**Primary objective:** Meet the exact evaluation contract while building a reliable system for 50,000 orders/day in one city.

This roadmap is the scope baseline. A checkbox may be marked complete only after implementation, automated verification and evidence are recorded. Estimates are planning ranges, not promises; one developer should re-estimate after the first vertical slice.

## 1. Product goal and scope

Tomato Live receives customer orders, verifies payment, allows restaurant state transitions, asynchronously assigns READY orders to eligible nearby riders, ingests rider GPS pings, and streams authorized tracking updates with a defensible ETA.

### In scope — mandatory

- JWT authentication and customer, restaurant, rider and admin roles.
- Request validation, resource authorization and one error envelope.
- Idempotent order creation and legal order state transitions.
- Payment webhook signature verification, timestamp tolerance and replay-safe processing.
- Rider location ingestion every ~5 seconds; offline eligibility after 60 seconds.
- Queue-driven nearest-rider dispatch within a configurable radius.
- Transactional capacity reservation and one active offer/assignment per order.
- 30-second offers, late-accept rejection and next-rider progression.
- Authenticated SSE tracking with reconnect/replay and grounded ETA.
- Tool-grounded support answers and evidence-backed delay classification.
- Exact evaluator hooks and exact response shapes.
- OpenAPI documentation at `/docs`.

### In scope — engineering quality

- PostgreSQL/PostGIS as durable source of truth.
- Redis/BullMQ for asynchronous work and ephemeral presence/cache.
- Transactional outbox for reliable event publication.
- Migrations, indexes, structured logs, metrics, tracing/correlation IDs.
- Unit, API, integration, race, security and load tests.
- Reproducible local environment, CI and deployment runbooks.

### Deferred until mandatory requirements pass

- Full customer/restaurant/rider product journeys that require authentication and backend endpoints not yet registered.
- WebGL/GLB 3D city visualization and advanced animation; the current frontend uses an illustrative SVG city scene.
- Multi-order route batching, surge-aware assignment and sophisticated route optimization.
- Multi-city, multi-region and multi-tenant support.
- Microservice extraction. Start with a modular monolith and separate API/worker processes from one backend codebase.

## 2. Architecture and non-negotiable invariants

### Runtime shape

```text
Clients / evaluator
       |
   Fastify API  -------------------- SSE gateway
       |                                  ^
       |                                  |
 PostgreSQL + PostGIS <--- outbox ---> Redis / BullMQ
       ^                                  |
       |                           dispatch / expiry /
       +--------------------------- outbox workers
```

- **API process:** authentication, authorization, validation, commands, queries, webhook ingress and SSE authorization. It must not run rider-search/dispatch inside an order HTTP request.
- **Worker process:** dispatch, offer expiry, outbox publishing and maintenance jobs. Workers are horizontally scalable and idempotent.
- **PostgreSQL/PostGIS:** authoritative order, payment, rider capacity, offer, assignment, idempotency, event and latest durable location state.
- **Redis:** queue transport, short-lived presence/geo acceleration, rate-limit counters and fanout. Redis is not the authority for order or capacity invariants.
- **SSE:** one-way customer tracking stream; REST remains the command channel.

### Correctness invariants — must always hold

1. An order has at most one active offer and at most one active assignment.
2. For every rider, `active_load + reserved_load <= capacity`.
3. A rider is dispatch-eligible only when active, location is valid and `last_seen_at` is within 60 seconds.
4. A pending offer can be accepted only when its durable status is pending and database/server time is strictly before `expires_at`.
5. An expired, superseded or already accepted offer can never mutate assignment state.
6. Every state transition is checked centrally and committed transactionally.
7. A paid/verified order is required before the order can transition to ACCEPTED.
8. Queue delivery is at-least-once; repeated jobs cannot duplicate state changes.
9. A committed state change and its outbox event are written in the same database transaction.
10. Support responses use authorized, current tool results; missing facts are reported as unknown, never guessed.

### Capacity and offer policy

Use a reservation-based policy so a rider cannot receive multiple outstanding offers that collectively exceed capacity:

- In one short PostgreSQL transaction, lock/recheck the rider row and conditionally increment `reserved_load` only when `active_load + reserved_load < capacity`.
- Create the pending offer with a durable `expires_at = now() + 30 seconds`; enforce one active offer per order with a partial unique index.
- On acceptance, atomically change the offer to accepted, decrement `reserved_load`, increment `active_load`, and create the unique order assignment.
- On decline/expiry/cancellation, release the reservation exactly once.
- The delayed queue job is a wake-up mechanism, not the authority. Acceptance always checks durable state and expiry in the transaction.
- When no candidate is available, persist a retryable dispatch state and use bounded backoff; do not spin a hot loop.

## 3. Delivery phases

### Phase 0 — engineering baseline and executable skeleton

**Planning estimate:** 0.5–1 day  
**Priority:** P0

**Scope**

- Confirm Node.js 22, TypeScript strictness, Fastify and dependency versions.
- Confirm backend package scripts, lockfile, lint, formatting and test runner.
- Establish module boundaries: `config`, `common`, `plugins`, `modules`, `workers`, `events`, `db`.
- Validate environment variables at startup; fail fast on missing/invalid configuration.
- Add request IDs, structured logging, graceful shutdown and health/readiness probes.
- Establish CI for install, typecheck, lint and tests.
- Start PostgreSQL/PostGIS and Redis through local Compose.

**Exit criteria**

- Fresh clone can install and start infrastructure using documented commands.
- API starts and shuts down cleanly.
- Health and readiness distinguish process liveness from dependency readiness.
- CI is green on a clean runner.
- No real secrets are committed; evaluation-only routes default off.

### Phase 1 — data model, migrations and API foundation

**Planning estimate:** 1–2 days  
**Priority:** P0

**Scope**

- Design normalized schema and forward-only migrations for users/actors, restaurants, riders, orders, order items, idempotency keys, payments/events, rider locations, offers, assignments, outbox and order events.
- Enable PostGIS and define SRID/coordinate conventions.
- Add constraints, foreign keys, unique indexes, partial indexes and query-oriented indexes.
- Implement Fastify plugins for database, Redis, auth, validation, error handling and OpenAPI.
- Implement one consistent error envelope with stable codes and request ID.
- Keep route handlers thin; domain/application services own business rules.
- Define transaction boundaries and repository interfaces without building speculative generic abstractions.

**Exit criteria**

- Migrations apply on an empty database and a documented rollback/restore path exists.
- Schema constraints protect critical uniqueness and referential invariants.
- `/docs` serves the current OpenAPI contract.
- Invalid payloads, missing resources and unexpected errors map to the common envelope.
- Integration tests run against real PostgreSQL/PostGIS and Redis where relevant.

### Phase 2 — authentication, roles and evaluator actors (M1 foundation)

**Planning estimate:** 1–2 days  
**Priority:** P0

**Scope**

- JWT issue/verification, issuer/audience, expiry and key rotation strategy.
- Roles: `customer`, `restaurant`, `rider`, `admin`.
- Ownership/resource policy helpers; URL IDs never imply authorization.
- Password/credential handling only if required by chosen actor onboarding; hash secrets with a suitable password KDF.
- Guard `POST /api/eval/actors` behind `EVAL_ENABLED=true`, deployment allowlisting/rate limiting and strict input bounds.
- Return exact evaluator actor response keys and nesting; generate tokens securely and expose only once.
- Prevent evaluator hook from becoming a public actor-provisioning backdoor.
- The evaluator route is bounded to 150 riders, 50 restaurants, 500 customers, 600 total actors, and capacity 1–20; production requires an exact IP allowlist and Redis-backed rate limiting.
- Evaluator-created rider profiles store the supplied initial position as WGS 84 geography in migration 003; this is fixture seeding, not live location ingestion.

**Exit criteria**

- Role matrix tests cover allowed and denied actions.
- Cross-customer, cross-rider and cross-restaurant access tests pass.
- Expired, malformed, wrong-issuer and wrong-audience JWTs are rejected.
- Evaluator hook is disabled by default and exact response shape is contract-tested.
- Evaluator actor/profile creation rolls back as one PostgreSQL transaction on failure.

### Phase 3 — order lifecycle and idempotent creation (M2)

**Planning estimate:** 2–3 days  
**Priority:** P0

**Scope**

- Implement `POST /api/orders`, `GET /api/orders/:id` and `POST /api/orders/:id/status`.
- Validate line items and calculate total server-side from trusted catalog/pricing data; never trust client total.
- Require `Idempotency-Key`; scope by actor and operation; persist normalized request hash and response.
- Same key + same request returns the original result; same key + different request returns stable 409.
- Centralize transitions: `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`, plus explicitly documented cancellation policy.
- Keep payment status separate from order status. A verified payment is a precondition for ACCEPTED.
- Use row locking or optimistic version checks to prevent concurrent illegal transitions.
- Write order event and outbox record in the same transaction as each state change.

**Exit criteria**

- Repeated create requests cannot create duplicate orders.
- Key reuse with a different payload is rejected.
- Illegal transitions and concurrent transition races are rejected.
- Order JSON always includes `id`, `status`, `total`.
- Tests cover ownership, validation, state transitions and transaction rollback.

### Phase 4 — payment webhook and payment gate (M6)

**Status:** VERIFIED on `main`; signed-webhook and payment-gate integration tests pass in the full CI run [#51818818593](https://github.com/SachinManral/tomato/actions/runs/51818818593).  
**Planning estimate:** 1–2 days  
**Priority:** P0

**Scope**

- Implement `POST /api/payments/webhook` with route-specific raw-body capture.
- Parse `X-Signature: t=<unix seconds>,v1=<hex>`; sign exact UTF-8 bytes `${t}.${rawBody}`.
- Enforce configured timestamp tolerance and constant-time signature comparison.
- Verify before trusting/parsing event data.
- Deduplicate provider event `id` with a database unique constraint.
- Validate event type, order existence, amount and currency/units against the stored order.
- Process webhook and payment/order event changes transactionally.
- Ensure payment success is required before ACCEPTED; duplicate delivery is safe.
- Keep `PAYMENT_WEBHOOK_SECRET` in deployment secrets only. Evaluator deployment value is configured out-of-band as specified by the brief.

**Exit criteria**

- Valid webhook succeeds and causes exactly one payment transition.
- Forged signature, altered body, malformed signature, old timestamp and amount mismatch are rejected.
- Duplicate event replay does not repeat side effects.
- Order cannot become ACCEPTED before payment success.
- Raw-body behavior is covered by an integration test, not only a mocked unit test.

### Phase 5 — rider profiles, location ingestion and presence (M3)

**Status:** VERIFIED on `main`; PR [#17](https://github.com/SachinManral/tomato/pull/17) is merged. Historical CI evidence: [run #51822772471](https://github.com/SachinManral/tomato/actions/runs/51822772471).  
**Priority:** P0

**Implemented scope**

- `POST /api/riders/:id/location` with rider self-authorization and admin access.
- Validate coordinate bounds, optional heading/speed and RFC 3339 `recorded_at`; reject samples older than the freshness window, too far in the future, or older than the latest stored sample.
- Persist latest location as PostGIS geography, device sample time as `location_recorded_at`, and server receipt time as `last_seen_at`. A rejected sample never refreshes presence.
- Add a bounded request body and Redis-backed token-scoped route limits (30 location writes/minute).
- Add `GET /api/riders/:id/offers` with the exact `{ "offers": [{ "offer_id", "order_id" }] }` response; list only pending, unexpired offers.
- Add the pending-offer table and uniqueness/index foundations required by Phase 6.
- Add a PostGIS eligible-rider query using `ST_DWithin`, distance ordering, active/available checks, positive remaining capacity and the configured 60-second freshness window.

**Remaining validation / exit evidence**

- CI passed: 53 unit tests, 41 PostgreSQL/PostGIS + Redis integration tests (including 7 rider tests), dependency audits, format/lint/typecheck, migration 007 apply and idempotent verification, and backend/frontend builds.
- Benchmark sustained location writes and spatial candidate queries with representative rider volume; record p50/p95/p99 and query plans before claiming throughput targets. This performance evidence remains outstanding.
- Redis GEO is intentionally not added until benchmarks demonstrate value; PostgreSQL/PostGIS remains authoritative.

### Phase 6 — asynchronous dispatch and concurrency correctness (M4)

**Planning estimate:** 3–5 days  
**Priority:** P0 — highest risk phase

**Scope**

- Trigger dispatch only after a committed READY transition; publish through transactional outbox.
- Implement BullMQ worker(s) with bounded retries, backoff, dead-letter/failed-job visibility and graceful shutdown.
- Query eligible candidates within configurable radius using PostGIS distance and stable tie-breaking.
- Recheck rider status, freshness and capacity in PostgreSQL transaction.
- Reserve rider capacity and create one 30-second offer atomically.
- Notify rider through offer query/notification channel; queue expiry wake-up.
- Accept endpoint uses conditional transaction checks on offer state and expiry.
- Expiry releases capacity exactly once and schedules the next eligible candidate.
- Handle duplicate queue jobs, worker crash/restart, DB/Redis outage and no-candidate retry.
- Never hold a database transaction open while waiting for rider response.
- Add metrics for queue lag, dispatch latency, candidate count, offer acceptance, expiry and retry.

**Required race tests**

- Two workers dispatch the same READY order.
- Two orders compete for the final rider capacity slot.
- Rider accepts at the same time as expiry.
- Late acceptance arrives after 30 seconds but before expiry job executes.
- Duplicate queue delivery and worker restart.
- Rider goes offline after candidate selection but before reservation.
- Payment/order cancellation races with dispatch.
- A rider with capacity 2 receives no more than two combined reserved + active loads.

**Exit criteria**

- Database constraints and transaction tests prove no double assignment and no capacity overflow.
- Late accept always fails regardless of queue timing.
- Offer expiry releases reservation once and next rider is attempted.
- Queue retries do not duplicate offers/assignments.
- G1 race suite passes against real PostgreSQL.

### Phase 7 — performance, resilience and observability hardening

**Planning estimate:** 2–3 days  
**Priority:** P0 before release

**Scope**

- Add query plans and indexes for hot paths: order lookup, idempotency, eligible riders, active offers, assignments, outbox polling and event replay. Migration `009` adds 8 PostGIS/spatial indexes and 3 monitoring views (`vw_outbox_backlog`, `vw_dispatch_states_summary`, `vw_rider_capacity`).
- Bound DB pool sizes, worker concurrency, Redis connections and request payload sizes.
- Add per-route rate limits and stricter limits for auth, location and evaluator hooks.
- Add request timeout/abort propagation and external provider timeouts.
- Add structured logs, request/trace correlation, metrics and health checks.
- Add outbox backlog monitoring, queue lag alerts and failed-job runbook.
- Add retention/partitioning strategy only when volume and measured query/write profile justify it.
- Benchmark location writes, dispatch queries and order reads with a reproducible harness. `tools/simulate-dispatch.ts` is currently a prototype and must not be used as evidence: its actor/rider ID wiring is inconsistent, it fabricates offer IDs, its latency sample is not READY-to-first-offer, and retry/queue/invariant metrics are not measured reliably. Repair and validate the harness before recording Phase 7 benchmark results.
- Tune based on measured bottlenecks; avoid premature caching and speculative complexity.

**Initial performance objectives (targets to validate, not claims)**

- Order create/read/status API p95 ≤ 200 ms under the defined baseline load, excluding external provider latency.
- Location ingest API p95 ≤ 100 ms under the location test profile.
- READY-to-first-offer p95 ≤ 2 seconds when an eligible rider exists and dependencies are healthy.
- No invariant violations at 100 riders / 300 orders over 2 minutes.
- Sustained test profile must include 50,000 orders/day equivalent traffic plus realistic peak bursts, location pings and concurrent SSE subscribers.
- Record environment, dataset, concurrency, warm-up, duration, p50/p95/p99, throughput, errors and resource saturation for every benchmark.

**Exit criteria**

- Baseline and peak-load reports are committed.
- No critical correctness/security regression under load.
- Performance targets are either met or documented with measured bottleneck and remediation issue.
- Recovery behavior is tested for Redis/worker restart and database connection interruption.

### Phase 8 — realtime tracking and ETA (M5)

**Planning estimate:** 2–3 days  
**Priority:** P1 after dispatch invariants are stable

**Scope**

- Implement `GET /api/orders/:id/track` using SSE.
- Authorize each subscriber against order ownership/role.
- Persist order events with monotonic per-order event IDs.
- Replay after `Last-Event-ID`, then continue live fanout without gaps/duplicates where possible.
- Send heartbeat comments, support reconnect, disconnect cleanup and bounded subscriber resources.
- Publish status and rider location only to the correct order stream.
- ETA v1: route duration provider if available; fallback to documented distance/speed estimate.
- Include timestamp, source and confidence/fallback indicator; never present stale coordinates as live.
- Protect against subscriber flooding and unauthorized stream enumeration.

**Exit criteria**

- Customer receives status/location updates for own order only.
- Reconnect replays missed persisted events.
- Stale/no-location state is explicit.
- SSE load test verifies connection count, memory, fanout latency and cleanup.
- ETA has tests for no rider, stale GPS, route provider timeout and fallback.

### Phase 9 — AI support and delay intelligence (M7)

**Planning estimate:** 2–3 days  
**Priority:** P1 after reliable order/event data exists

**Scope**

- Implement `POST /api/support/ask`.
- Define typed tools: get order status, latest rider location, order event timeline and delay evidence.
- Enforce actor ownership in the tool layer, not only in prompt instructions.
- Use provider adapter with strict timeout, token budget, structured output and fallback.
- Model can summarize tool results; it cannot author status, coordinates, payment state or ETA.
- If tool facts are missing/stale, respond that the system cannot verify.
- Delay classifier returns category, evidence event IDs, confidence and model/version; it is an operational annotation, not authoritative order state.
- Redact personal/payment data from model context and logs.
- Add prompt-injection tests using untrusted order notes and customer text.

**Exit criteria**

- Answers to “where is my order?” and “why is it late?” are grounded in real authorized tool output.
- Cross-customer data access is impossible at tool boundary.
- Missing facts yield an explicit unknown response.
- AI outage does not affect order/dispatch APIs.
- Classification output includes evidence and uncertainty.

### Phase 10 — evaluator contract, deployment and release

**Planning estimate:** 2–3 days  
**Priority:** P0 release gate

**Scope**

- Validate every exact required route/method/header and response shape against evaluator tests.
- Keep `POST /api/eval/actors` disabled by default; enable only on isolated evaluation deployment.
- Configure webhook secret through deployment secret store, never repository files.
- Deploy API and worker as separate processes from the same backend artifact.
- Provision PostgreSQL/PostGIS and Redis with backups, TLS/network controls and resource limits.
- Apply migrations as a controlled release step.
- Add readiness/liveness, graceful shutdown and rollback runbook.
- Run clean-environment smoke tests and evaluation-like suite.
- Verify public repository and inspect current tree and Git history for secrets.
- Record actual test/benchmark output and known limitations.

**Exit criteria**

- Required evaluation contract passes in a clean deployment.
- API and worker can restart independently without losing durable work.
- Secrets are not exposed in repository, logs or frontend bundle.
- Runbooks cover deploy, migration, rollback, queue recovery and incident triage.
- README and feature status reflect only verified behavior.

### Phase 11 — frontend integration and progressive enhancement

**Planning estimate:** 3–5 days  
**Priority:** P2

**Scope**

- Continue improving the typed API client and validate it against the actual registered backend routes.
- Existing views: overview/health, dispatch workflow explanation, order lookup and status actions, rider offer/location tools, and tracking availability.
- Add full auth-aware journeys when a supported authentication/onboarding flow is available.
- Add order listing, rider roster and dispatch queue views only after those read APIs exist.
- Add live tracking and ETA after Phase 8 SSE is registered and tested.
- Keep the city illustration clearly labelled as demo art; implement WebGL/GLB only as progressive enhancement with a static fallback.
- Loading, empty, stale, error and reconnect states must reflect real API behavior.
- Do not duplicate backend authorization or business invariants as frontend authority.

**Exit criteria**

- Core journeys work against deployed backend.
- UI handles API failures and SSE reconnect correctly.
- Accessibility, responsive and browser tests pass.
- Frontend does not block backend evaluation readiness.

## 4. Release gates

| Gate                      | Required evidence                                       |
| ------------------------- | ------------------------------------------------------- |
| G0 — runnable baseline    | Clean install, CI, health/readiness, migrations         |
| G1 — secure API           | JWT/roles, validation, error contract, evaluator guard  |
| G2 — order correctness    | Idempotency, state-machine and ownership tests          |
| G3 — payment correctness  | Raw-body HMAC, tolerance, replay and amount tests       |
| G4 — location correctness | PostGIS query, freshness/offline and ingestion tests    |
| G5 — dispatch correctness | Race suite, invariant assertions, late-accept test, invariant assertions under load |
| G6 — performance          | Reproducible benchmark report and no invariant failures |
| G7 — realtime/support     | SSE replay/auth and grounded AI tests                   |
| G8 — release              | Evaluation contract, deployment, secrets and runbooks   |

A phase is not considered complete because files exist or a coding agent says it is done. It is complete only when its exit criteria are demonstrated.

## 5. Scope control

- Preserve all required API paths, methods, header names and evaluator response keys exactly.
- Any proposed contract change requires an explicit decision and evaluator compatibility review.
- New feature requests must identify user value, acceptance criteria, security impact, performance impact and what is deferred.
- Do not add microservices, Kafka, Kubernetes, GraphQL, elaborate event sourcing or an AI agent framework unless a measured requirement justifies them.
- Prefer the simplest implementation that proves the invariant.
- Keep the backend deployable before frontend polish.
- Record architecture changes in `DECISIONS.md`; record current progress in `MEMORY.md`; update OpenAPI and tests with every API change.

## 6. Current status

- **Phase 0 & 0.1 (Engineering baseline & stabilization):** Merged and verified on `main` (CI run #19 passed).
- **Phase 1A & 1A.1 (PostgreSQL/PostGIS migration infrastructure):** Merged and verified on `main` (CI run #19 passed).
- **Phase 1B.1 (Core actors, restaurants, riders and catalog schema):** Verified by GitHub Actions run #25, including real PostgreSQL/PostGIS and Redis integration tests.
- **Phase 3 (Order lifecycle and idempotent creation M2): VERIFIED on `main`.** GitHub Actions [run #46](https://github.com/SachinManral/tomato/actions/runs/51812481813) passed 49 unit tests, 25 PostgreSQL/PostGIS + Redis integration tests (including order creation/idempotency/authorization/payment-gate/transition-race cases), formatting, lint, typecheck, backend build, frontend typecheck/build, migration apply and idempotent re-run for migrations 001–005, and checksum verification with no mismatches.
- **Phase 4 (Payment webhook and payment gate M6): VERIFIED on `main`.** Full CI evidence is recorded in [run #51818818593](https://github.com/SachinManral/tomato/actions/runs/51818818593).
- **Phase 5 (Rider location and presence M3): VERIFIED on `main`.** PR #17 is merged into `main` (`6573dec`); full CI evidence was recorded in [run #51822772471](https://github.com/SachinManral/tomato/actions/runs/51822772471).
- **Phase 6 (Asynchronous dispatch and concurrency correctness M4):** VERIFIED on `main`; race suite passes with three regression fixes: late-accept returns 409 OFFER_EXPIRED, rider selection deterministic under cancellation-versus-acceptance, repeated DELIVERED is idempotent. Database constraints and transaction tests prove no double assignment and no capacity overflow.
- **Phase 7 (performance, resilience and observability): NOT VERIFIED.** Migration 009's SQL defects have been corrected, and the migration passes in CI run [#52267394454](https://github.com/SachinManral/tomato/actions/runs/52267394454). The dispatch simulator remains invalid as benchmark evidence; repair it and run reproducible load tests before marking the phase complete.
- **Phase 8 (SSE tracking and ETA):** Not implemented; tracking route is not registered.
- **Phase 9 (AI support):** Not implemented; support route is not registered.
- **Frontend:** Multi-route operations workspace merged in PR #22. It does not yet provide live tracking, ETA, dispatch queue listing, rider roster or standard authentication.
