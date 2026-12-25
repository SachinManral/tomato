# Implementation roadmap

The work is intentionally staged so each checkpoint produces a verifiable increment. Aim for reviewable commits across the five-day build window rather than a single large commit.

## Phase 0 — foundation

- [x] Separate backend and frontend directories.
- [x] Add project-level agent/memory/decision/workflow docs.
- [x] Write architecture and exact API contract.
- [x] Add local infrastructure scaffold and environment examples.
- [ ] Generate app manifests and lockfiles after final stack/version review.
- [ ] Add CI typecheck/lint/test jobs as apps become runnable.

## Phase 1 — backend skeleton and M1/M2

- [ ] Fastify bootstrap, config validation, request IDs and common error handler.
- [ ] JWT authentication and role/resource authorization.
- [ ] PostgreSQL schema/migrations and health/readiness.
- [ ] Request schemas and `/docs` OpenAPI registration.
- [ ] Order creation with durable idempotency key.
- [ ] Central order state machine and cancellation policy.
- [ ] Order API unit and integration tests.

## Phase 2 — M6 payments

- [ ] Raw-body webhook route and HMAC signature verification.
- [ ] Timestamp tolerance and constant-time comparison.
- [ ] Event ID unique constraint and replay-safe processing.
- [ ] Amount/order validation and payment gate before ACCEPTED.
- [ ] Forged/replayed webhook integration tests.

## Phase 3 — M3 rider presence

- [ ] Rider model with capacity and last-seen timestamp.
- [ ] PostGIS spatial index and nearby query.
- [ ] Location ingestion API with validation and efficient latest-location upsert.
- [ ] Redis presence/geo cache with expiry.
- [ ] Offline threshold after 60 seconds, enforced in candidate query.
- [ ] Location write/query tests.

## Phase 4 — M4 dispatch correctness

- [ ] Durable outbox and order-ready enqueue.
- [ ] Dispatch worker with nearest eligible rider query.
- [ ] Transactional offer and capacity reservation.
- [ ] 30-second durable expiry and next-rider attempt.
- [ ] Accept compare-and-set with expiration check.
- [ ] Race tests: same order, final capacity slot, late accept, duplicate jobs, worker crash/retry.
- [ ] `GET /api/riders/:id/offers` exact output.
- [ ] 100 rider / 300 order / two-minute simulator and metrics.

## Phase 5 — M5 live tracking

- [ ] Order event persistence and monotonic event IDs.
- [ ] Authenticated SSE endpoint with replay and heartbeat.
- [ ] Rider location/status publish to authorized order stream.
- [ ] ETA strategy and fallback labels.
- [ ] SSE reconnect, privacy and stale-location tests.

## Phase 6 — M7 AI support

- [ ] Tool definitions for order status, rider location, event timeline and delay classification.
- [ ] Ownership checks in every tool.
- [ ] AI provider adapter with strict structured outputs and timeouts.
- [ ] Grounded support response and “unknown” fallback.
- [ ] Ops delay classification evidence and audit trail.
- [ ] Tests proving model cannot invent status or expose another customer's order.

## Phase 7 — frontend and visual quality

- [ ] Create Next.js app shell and typed backend client.
- [ ] Design tokens, layout, navigation and responsive states.
- [ ] Dispatch operations dashboard (queue, offer timer, riders, map).
- [ ] Order detail and live tracking page (SSE).
- [ ] Auth-aware role navigation.
- [ ] Add a subtle 3D city/route scene only after static design works.
- [ ] Lazy load GLB/canvas, optimise assets and respect reduced motion.
- [ ] Browser tests for key workflows.

## Phase 8 — release/evaluation

- [ ] Deploy backend, worker, Postgres/PostGIS, Redis and frontend.
- [ ] Configure evaluator env flag and webhook secret at deployment only.
- [ ] Run full automated evaluation-like suite in incognito / clean environment.
- [ ] Confirm public repository, no secret in current tree or Git history.
- [ ] Record exact tests, latency results, known limitations and AI usage.
