# WORKFLOWS.md — repeatable engineering workflows

## 1. Start a development session

1. Read `AGENTS.md`, `MEMORY.md`, `DECISIONS.md` and this file.
2. Check `git status` and review the latest commits/branch before editing.
3. Pick one small, testable milestone from `docs/ROADMAP.md`.
4. Confirm whether the change affects the API contract, database schema, event schema or security boundary.
5. Update the relevant OpenAPI schema and tests alongside implementation.

## 2. Implement a backend feature

1. Define domain types and invariants.
2. Define request/response schemas and authorization rules.
3. Add migration(s) before depending on new persisted fields/indexes.
4. Implement application service and repository methods.
5. Keep handlers thin and avoid cross-module circular imports.
6. Add unit tests for decision logic and integration tests for persistence/transaction behavior.
7. Add observability: request ID, structured event, useful metrics; omit secrets/PII.
8. Run `npm run typecheck`, `npm run lint` and relevant tests.
9. Update `MEMORY.md`, `DECISIONS.md` and feature status if facts changed.

## 3. Dispatch and race-condition workflow

1. Simulate at least two workers trying to dispatch the same READY order.
2. Simulate two orders contending for the final available rider slot.
3. Simulate acceptance racing the 30-second offer expiry.
4. Simulate duplicate queue delivery and worker restart.
5. Assert one active offer/assignment per order and `active_load <= capacity` for every rider.
6. Assert a late acceptance returns a conflict/expired response and cannot mutate assignment state.
7. Assert all failed/expired offers permit the next candidate to be considered.
8. Run the load simulator at 100 riders / 300 orders / 2 minutes and record latency and invariant counts.

## 4. Payment webhook workflow

1. Read the request as raw bytes.
2. Parse `t` and `v1` from `X-Signature` and reject malformed values.
3. Reject timestamps outside the allowed tolerance.
4. Compute HMAC-SHA256 over `${t}.${rawBody}` using the configured secret.
5. Compare hex signatures in constant time.
6. Parse and validate the event after signature verification.
7. Insert event ID with a unique constraint; duplicate event IDs return an idempotent success without repeating state changes.
8. Verify amount/currency against the order and move to the paid/accepted flow only after successful verification.
9. Test forged signature, altered body, old timestamp, duplicate event ID and amount mismatch.

## 5. Rider location workflow

1. Validate coordinate bounds and rider identity.
2. Update the durable latest location and timestamp; use PostGIS geography index for nearby queries.
3. Update Redis presence/geo cache with TTL as an acceleration layer, not sole source of truth.
4. Treat ping age above 60 seconds as offline, even if a stale cache entry remains.
5. Throttle/aggregate durable history writes; do not store every ping in an unbounded table without retention policy.
6. Broadcast authorized tracking updates through the event layer.

## 6. Frontend visual workflow (adapted from supplied PDF)

1. **Reference:** collect 5–8 relevant dashboard/map references; write one sentence for the visual direction.
2. **Stack:** keep the UI stack small and record library choices in `DECISIONS.md`.
3. **Visuals and 3D:** establish map/route visual hierarchy first; generate assets only when they add product value. If using GLB, clean in Blender, compress with meshopt/Draco and document origin/licence.
4. **Structure:** build responsive layout, spacing, typography and semantic components with no motion.
5. **Motion:** add subtle GSAP/Framer Motion effects and smooth scrolling only where appropriate; respect `prefers-reduced-motion`.
6. **Polish:** tune contrast, responsive behavior, loading/error/empty states and micro-interactions.
7. **Components:** reuse a small consistent set of cards, status badges, tables and panels. Avoid mixing unrelated component styles.
8. **Backend:** wire typed API contracts, auth, SSE and error states only after the UI skeleton is stable.
9. **Performance:** lazy-load 3D, pause off-screen rendering, cap DPR, test mobile and provide non-WebGL fallback.

## 7. Release checklist

- [ ] All required endpoint paths and methods unchanged.
- [ ] OpenAPI at `/docs` is current.
- [ ] Migrations applied and rollback strategy understood.
- [ ] Unit, API, integration and race tests pass.
- [ ] Dispatch load test completed; no invariant violations.
- [ ] Webhook signature and replay tests pass.
- [ ] SSE reconnect/auth behavior verified.
- [ ] `EVAL_ENABLED` off by default; enabled only in evaluation deployment.
- [ ] `.env` and secrets excluded from commit and history.
- [ ] Deployment tested in an incognito window with no local-only dependencies.
- [ ] README feature status, test log and AI usage log updated honestly.
- [ ] At least one useful, reviewable commit per work session; avoid one giant final commit.
