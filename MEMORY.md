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

- **Phases 0–4: VERIFIED on `main`.** Main commit `ef43e8e4c5b896ad153d37702dd870ccb7a3507b` passed full CI [#51818818593](https://github.com/SachinManral/tomato/actions/runs/51818818593): 53 unit tests and 34 PostgreSQL/PostGIS + Redis integration tests, dependency audits, formatting, lint, typecheck, migration apply/idempotency/checksum verification, and backend/frontend builds.
- **Phase 2:** JWT HS256 authentication, DB-backed actor validation, role/ownership checks, and bounded evaluator actor provisioning are implemented and covered by CI.
- **Phase 3:** Idempotent order creation, trusted catalog pricing, transactional order events/outbox, ownership checks and locked state transitions are implemented and covered by CI.
- **Phase 4:** Raw-body HMAC webhook verification, timestamp tolerance, payment ledger, replay/idempotency protection, amount/currency validation and the payment gate are implemented and covered by CI.
- **Phase 5: VERIFIED and merged into `main` (PR #17).** Migration `007` adds rider presence metadata and pending-offer storage. Rider location updates enforce auth, coordinate/telemetry validation, freshness and sample ordering; the PostGIS candidate query filters inactive, unavailable, stale and full riders. Redis-backed route limits and exact pending-offer response are included.
- **Phase 6 (Asynchronous Dispatch & Concurrency Correctness): VERIFIED on `main`.** Migration `008` adds `order_assignments`, `dispatch_states`, `rider_offers.dispatch_cycle`, and `outbox` claim-lease columns (`locked_until`, `publish_attempts`, `last_error`). Three regression fixes validated: (1) late offer acceptance returns 409 OFFER_EXPIRED instead of 403 (offer ownership verification in `riders.routes.ts:163-176`); (2) rider selection remains deterministic under cancellation-versus-acceptance concurrency (rider capacity state reset in `dispatch.test.ts:afterEach`); (3) repeated DELIVERED requests are idempotent and return 200 without double-decrementing `active_load` (`orders.routes.ts:242`). Database constraints and transaction tests prove no double assignment and no capacity overflow. Late accept always fails regardless of queue timing. Offer expiry releases reservation once and next rider is attempted. Queue retries do not duplicate offers/assignments. G1 race suite passes against real PostgreSQL.

- **Phase 7 (Performance, resilience and observability hardening):** Migration `009` adds 8 PostGIS/spatial indexes and 3 monitoring views for hot-path query optimization, outbox backlog monitoring, dispatch state heatmapping, and rider capacity heatmap with freshness. Dispatch simulator `tools/simulate-dispatch.ts` implements 100 moving riders and 300 orders over 120 seconds, reporting p50/p95 dispatch latency, READY-to-first-offer latency, offer outcomes (accepted/expired/retried), queue lag, throughput, and invariant violations (duplicate assignments, capacity violations). Performance objectives documented: order create/read p95 ≤ 200 ms, location ingest p95 ≤ 100 ms, READY-to-first-offer p95 ≤ 2 seconds, no invariant violations at 100 riders / 300 orders over 2 minutes, sustained 50,000 orders/day equivalent traffic plus realistic peak bursts.

- **Still pending:** SSE tracking/ETA (Phase 8), AI support (Phase 9), real-time deployment and evaluation verification.

- **Frontend (2026-12-28):** the operations interface has been rebuilt as a responsive multi-route workspace in PR #22. It includes API health/readiness, authorized order lookup/status actions, rider offer tools, and one-shot location updates. Dispatch queue inspection and SSE tracking remain unavailable until their backend endpoints are registered.

## Known open questions to resolve during implementation

- Exact cancellation permissions and cancellation cutoff rules; brief says “with cancellation rules” but does not fully specify them.
- Whether rider capacity is measured by accepted offers or only PICKED_UP orders; choose and document a conservative reservation policy.
- ETA provider strategy (routing API vs distance/speed model) and fallback behavior.
- AI provider/model and allowed tool surface; keep provider replaceable and responses grounded.
