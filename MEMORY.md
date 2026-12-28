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

## Current state (2026-12-28)

- **Phases 0–6: implemented on `main`.** Phases 0–4 have historical full-CI evidence in [run #51818818593](https://github.com/SachinManral/tomato/actions/runs/51818818593); Phase 5 merged in PR #17 and Phase 6 dispatch/concurrency work is present on `main`. The latest main CI, [run #52267394454](https://github.com/SachinManral/tomato/actions/runs/52267394454) on commit `25c1afe`, passed backend formatting, lint, typecheck, unit/integration tests, migration execution and build, plus frontend typecheck and build.
- **Phase 2:** JWT HS256 authentication, DB-backed actor validation, role/ownership checks, and bounded evaluator actor provisioning are implemented and covered by CI.
- **Phase 3:** Idempotent order creation, trusted catalog pricing, transactional order events/outbox, ownership checks and locked state transitions are implemented and covered by CI.
- **Phase 4:** Raw-body HMAC webhook verification, timestamp tolerance, payment ledger, replay/idempotency protection, amount/currency validation and the payment gate are implemented and covered by CI.
- **Phase 5: VERIFIED and merged into `main` (PR #17).** Migration `007` adds rider presence metadata and pending-offer storage. Rider location updates enforce auth, coordinate/telemetry validation, freshness and sample ordering; the PostGIS candidate query filters inactive, unavailable, stale and full riders. Redis-backed route limits and exact pending-offer response are included.
- **Phase 6 (Asynchronous Dispatch & Concurrency Correctness): VERIFIED on `main`.** Migration `008` adds `order_assignments`, `dispatch_states`, `rider_offers.dispatch_cycle`, and `outbox` claim-lease columns (`locked_until`, `publish_attempts`, `last_error`). Three regression fixes validated: (1) late offer acceptance returns 409 OFFER_EXPIRED instead of 403 (offer ownership verification in `riders.routes.ts:163-176`); (2) rider selection remains deterministic under cancellation-versus-acceptance concurrency (rider capacity state reset in `dispatch.test.ts:afterEach`); (3) repeated DELIVERED requests are idempotent and return 200 without double-decrementing `active_load` (`orders.routes.ts:242`). Database constraints and transaction tests prove no double assignment and no capacity overflow. Late accept always fails regardless of queue timing. Offer expiry releases reservation once and next rider is attempted. Queue retries do not duplicate offers/assignments. G1 race suite passes against real PostgreSQL.

- **Phase 7 (Performance, resilience and observability): NOT VERIFIED.** Migration `009` initially contained invalid schema references and a volatile `NOW()` partial-index predicate. The corrections are now present on `main`, and migration execution passed in CI run #52267394454. `tools/simulate-dispatch.ts` remains a prototype, not benchmark evidence: it constructs rider actor IDs separately from database-generated actor IDs, generates offer IDs rather than reading real offers, measures request attempts rather than READY-to-first-offer, and does not substantiate retry/queue/invariant metrics. Do not use its reported performance figures for acceptance.

- **Still pending:** Phase 7 repair/benchmark validation; authenticated SSE tracking/ETA (Phase 8); grounded AI support (Phase 9); deployment and evaluation verification.

- **Frontend integration (2026-12-28):** follow-on branch `feat/full-operations-ui-3d-backend-integration` extends PR #22 with public read-only restaurant/menu catalogue endpoints, idempotent order creation using existing customer JWTs, order lookup/status actions, rider offer acceptance, opt-in five-second location updates, additional food imagery and a procedural WebGL city with a CSS fallback. This branch is pending CI/PR review. Standard login/token issuance, general order listing, rider roster, dispatch queue telemetry, SSE/ETA and support remain unimplemented.

## Known open questions to resolve during implementation

- Exact cancellation permissions and cancellation cutoff rules; brief says “with cancellation rules” but does not fully specify them.
- Whether rider capacity is measured by accepted offers or only PICKED_UP orders; choose and document a conservative reservation policy.
- ETA provider strategy (routing API vs distance/speed model) and fallback behavior.
- AI provider/model and allowed tool surface; keep provider replaceable and responses grounded.
