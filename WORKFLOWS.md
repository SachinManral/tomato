# WORKFLOWS.md — repeatable engineering workflows

This file defines the day-to-day implementation mechanics. The delivery cadence, story lifecycle, Definition of Ready/Done and review policy live in [docs/AGILE-METHODOLOGY.md](docs/AGILE-METHODOLOGY.md). The phased scope and release gates live in [docs/ROADMAP.md](docs/ROADMAP.md).

## 1. Start a development session

1. Read `AGENTS.md`, `MEMORY.md`, `DECISIONS.md` and this file.
2. Check `git status`, current branch and recent commits before editing.
3. Select one ready story from the current roadmap phase.
4. Confirm API, schema, event, security and performance impact.
5. Define acceptance criteria and tests before implementation.
6. Keep the diff focused; do not combine unrelated cleanup with feature work.

## 2. Implement a backend feature

1. Define domain types and invariants.
2. Define request/response schemas, role and resource authorization.
3. Add migration(s) and indexes before depending on new persisted fields.
4. Implement application service and repository methods.
5. Keep handlers thin: validate → authenticate/authorize → invoke service → map response.
6. Keep transactions short and make state changes plus outbox events atomic.
7. Add unit tests for domain logic and integration tests for persistence/transaction behavior.
8. Add structured logs, request IDs and useful metrics; omit secrets and unnecessary PII.
9. Run typecheck, lint, formatting and relevant tests.
10. Review query plans, failure/retry behavior and security boundaries.
11. Update OpenAPI, module docs and roadmap only after behavior is verified.

## 3. Dispatch and race-condition workflow

1. Dispatch only from an asynchronous worker after a committed READY transition.
2. Claim/recheck the order and query nearby candidates using PostGIS.
3. Recheck rider active state, location freshness and capacity in PostgreSQL.
4. Reserve one rider slot and create the pending offer in a short transaction.
5. Enforce one active offer per order with a database constraint.
6. Schedule a durable 30-second expiry wake-up; treat database `expires_at` as authority.
7. On accept, conditionally transition offer and assignment in one transaction.
8. On expiry/decline, release the reservation exactly once and consider the next candidate.
9. Simulate two workers dispatching the same order.
10. Simulate two orders competing for the final rider slot.
11. Simulate acceptance racing expiry, including acceptance after expiry but before the expiry job runs.
12. Simulate duplicate queue delivery, worker restart, rider going offline and order cancellation.
13. Assert `active_load + reserved_load <= capacity` and at most one active assignment per order.
14. Run the 100-rider / 300-order / 120-second scenario and record latency, queue lag and invariant counts.

## 4. Payment webhook workflow

1. Read the route body as raw bytes.
2. Parse and validate `t` and `v1` from `X-Signature`.
3. Reject malformed signatures and timestamps outside configured tolerance.
4. Compute HMAC-SHA256 over `${t}.${rawBody}` using the configured secret.
5. Compare hex signatures in constant time.
6. Only after signature verification, parse and validate the event.
7. Insert event ID under a unique constraint and process payment/order changes transactionally.
8. Verify amount, currency/unit and order mapping against stored records.
9. Ensure duplicate event delivery does not repeat side effects.
10. Test forged signature, altered body, old timestamp, duplicate event ID and amount mismatch.
11. Never store the evaluator secret in source control; set it only in the isolated deployment secret store.

## 5. Rider location workflow

1. Authenticate the rider and verify the URL rider ID matches the principal unless admin.
2. Validate coordinate bounds, timestamp and optional telemetry.
3. Reject or safely ignore out-of-order/stale updates.
4. Update latest durable location and last-seen time; use PostGIS geography index for proximity.
5. Update Redis presence/geo cache with TTL as an acceleration layer.
6. Treat ping age above 60 seconds as offline in the candidate query itself.
7. Define history retention and avoid unbounded writes per ping.
8. Publish authorized tracking updates through persisted events/outbox.
9. Benchmark write rate, spatial query latency and cache/database resource use.

## 6. API and schema workflow

1. Preserve all required paths, methods, headers and evaluator response shapes.
2. Update OpenAPI and API contract docs with every externally visible behavior change.
3. Validate params, query, headers and body at the edge.
4. Use one stable error envelope and machine-readable error codes.
5. Add contract tests for success, validation, authorization, conflict and not-found cases.
6. Keep response fields stable; additive changes must still be reviewed for evaluator compatibility.

## 7. SSE tracking workflow

1. Authenticate and authorize the subscriber for the requested order.
2. Replay persisted events after `Last-Event-ID`.
3. Subscribe to live fanout without an unbounded in-memory event buffer.
4. Send heartbeat comments and clean up listeners on disconnect.
5. Bound concurrent streams and apply backpressure/timeouts.
6. Publish only the requested order's events.
7. Test reconnect, missed-event replay, stale GPS, unauthorized access and connection cleanup.

## 8. AI support workflow

1. Resolve the authenticated actor and order ownership before tool execution.
2. Define narrow typed tools for order status, location, timeline and delay evidence.
3. Return structured facts with timestamps and freshness indicators.
4. Let the model summarize facts only; it cannot invent missing state or coordinates.
5. Return an explicit unknown response when tools fail or data is stale.
6. Apply timeouts, token budgets, redaction and prompt-injection defenses.
7. Test cross-customer access, untrusted order notes, provider timeout and unsupported questions.

## 9. Performance workflow

1. Define workload, dataset size, concurrency, duration and environment.
2. Capture baseline p50/p95/p99, throughput, errors, queue lag and resource utilization.
3. Inspect hot SQL with `EXPLAIN (ANALYZE, BUFFERS)`.
4. Verify indexes are used with representative data.
5. Tune one bottleneck at a time; rerun the same workload.
6. Check correctness invariants during every load test.
7. Commit benchmark method and results; do not report targets as achieved without evidence.

## 10. Release checklist

- [ ] Exact required endpoint paths, methods and test-hook shapes preserved.
- [ ] OpenAPI at `/docs` matches implementation.
- [ ] Migrations apply cleanly and rollback/restore strategy is understood.
- [ ] Unit, API, integration, security and race tests pass as applicable.
- [ ] Dispatch load test completed with zero double assignments and zero capacity violations.
- [ ] Webhook signature, tolerance, amount and replay tests pass.
- [ ] SSE authorization, reconnect and replay behavior verified.
- [ ] `EVAL_ENABLED` defaults to false; enabled only in isolated evaluation deployment.
- [ ] Secrets excluded from source, frontend bundle and logs.
- [ ] Deployment tested in a clean environment with no local-only dependencies.
- [ ] README, roadmap, AI usage log and runbooks accurately reflect verified status.
- [ ] Changes reviewed in a focused PR with test evidence and rollback notes.
