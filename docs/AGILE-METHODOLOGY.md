# Tomato Live — Agile delivery and engineering methodology

**Method:** Lightweight Scrum planning with Kanban execution and trunk-based integration.  
**Delivery priority:** Backend correctness, security and performance before frontend feature work.  
**Team assumption:** Solo developer supported by coding agents; adapt ceremonies rather than simulate a large team.

This document defines how work is selected, implemented, reviewed, tested and released. It is intended to keep delivery incremental and auditable without introducing process overhead.

## 1. Delivery principles

1. **Contract first:** keep the evaluation API contract exact; update OpenAPI and tests with implementation.
2. **Backend first:** deliver working backend vertical slices before frontend feature development.
3. **Correctness before throughput:** prove database invariants and race safety before scaling worker concurrency.
4. **Security by default:** authenticate, authorize, validate and rate-limit at the boundary; secrets stay out of source control.
5. **Measure before optimizing:** establish baseline and load profiles, inspect query plans, then tune.
6. **Small changes:** one focused issue and reviewable pull request per logical change.
7. **Evidence over claims:** completion requires tests, benchmark output or manual verification appropriate to the task.
8. **Modular monolith:** keep domain boundaries clear without premature distributed-system complexity.
9. **Reuse intentionally:** share stable policies, schemas and utilities; avoid generic abstractions with only one use case.
10. **Operational readiness:** every async workflow needs retries, observability, recovery and a runbook.

## 2. Work hierarchy

Use this hierarchy in GitHub Issues/Projects:

- **Initiative:** major outcome, e.g. Dispatch correctness.
- **Epic:** cohesive capability, e.g. transactional rider offers.
- **Story:** user/system outcome with acceptance criteria.
- **Task:** implementation unit that can be reviewed independently.
- **Bug:** observed deviation from expected behavior.
- **Spike:** time-boxed research that must produce a decision, benchmark or prototype.

Suggested labels:
- Priority: `P0-critical`, `P1-high`, `P2-normal`, `P3-low`
- Type: `type:feature`, `type:bug`, `type:security`, `type:performance`, `type:docs`, `type:spike`
- Area: `area:auth`, `area:orders`, `area:payments`, `area:riders`, `area:dispatch`, `area:tracking`, `area:support`, `area:infra`, `area:frontend`
- State: `status:blocked`, `status:needs-review`, `status:needs-test`

## 3. Prioritization

Use this order when selecting work:

1. P0 correctness/security blockers and evaluator contract.
2. Data model and API foundations required by multiple features.
3. Payment, order and dispatch invariants.
4. Location and dispatch performance.
5. Realtime tracking and support.
6. Operational hardening and release evidence.
7. Frontend integration and optional bonus features.

Do not start batching, surge pricing, 3D polish or advanced AI orchestration while mandatory backend gates are failing.

## 4. Iteration cadence

Use one-week iterations where practical. If working alone, a week is a planning boundary, not a deadline.

### Iteration planning (30–45 minutes)

- Review roadmap and unresolved blockers.
- Select one iteration goal and a small set of stories.
- Confirm dependencies and capacity.
- Write acceptance criteria and test approach before implementation.
- Identify schema/API/security/performance impacts.
- Break work into tasks sized roughly 0.5–1.5 days; split larger tasks.
- Keep 15–20% capacity for defects, integration and unexpected work.

### Daily check-in (5–10 minutes)

Record:
- What reached a verified state yesterday?
- What is the next smallest deliverable?
- What is blocked and what decision/input resolves it?
- Are tests, migrations or contract docs falling behind?

### Backlog refinement (20–30 minutes weekly)

- Clarify vague stories.
- Remove duplicates and obsolete tasks.
- Add edge cases, test data and operational acceptance criteria.
- Re-estimate based on current code and measured complexity.
- Do not refine speculative future features in detail.

### Iteration review (20–30 minutes)

Demonstrate working API behavior, tests, logs or benchmark results. Do not present mock screens or unimplemented folders as completed functionality.

### Retrospective (10–15 minutes)

Choose at most two process improvements for the next iteration. Examples: shorten feedback time, improve race-test reliability or reduce flaky integration setup.

## 5. Definition of Ready

A story is ready only when:

- User/system outcome and scope are clear.
- Acceptance criteria are testable.
- Required API contract and actor/role are identified.
- Data model and migration impact are understood or explicitly a spike.
- Security/privacy implications are considered.
- Failure, retry, duplicate and concurrency cases are identified where relevant.
- Dependencies and test environment are available.
- Story can be completed and reviewed in a small increment.

## 6. Definition of Done

A story is done only when all applicable checks pass:

### Implementation
- Code follows module boundaries and TypeScript strictness.
- Handlers are thin; business rules live in domain/application services.
- No duplicated business invariant or unnecessary abstraction.
- Config is validated and safe defaults are used.
- Resource cleanup, timeouts and graceful failure are handled.

### API and data
- OpenAPI matches actual behavior.
- Input, params, headers and output are validated.
- Authorization checks resource ownership.
- Migrations and indexes are included and reviewed.
- Transactions protect state changes and uniqueness invariants.
- Idempotency and retry semantics are documented.

### Quality
- Unit tests cover domain decisions.
- Integration tests cover database/queue/webhook/SSE behavior as applicable.
- Race tests cover concurrent mutation for critical flows.
- Lint, formatting, typecheck and relevant test suites pass.
- No flaky test is ignored without a tracked issue.

### Security and operations
- No secret, token, credential or sensitive payload in code/logs.
- Rate limits and payload bounds are applied where needed.
- Structured logs and metrics support diagnosis.
- Failure/retry/recovery behavior is documented.
- Performance impact is measured for hot paths.

### Documentation and delivery
- README, roadmap, OpenAPI and relevant module docs are current.
- Exact verification commands and outcomes are recorded.
- Pull request has scope, risk, test evidence and rollback notes.
- No claim of completion without evidence.

## 7. Engineering workflow

1. Start from a clean working tree; inspect branch and latest commits.
2. Create a short-lived branch: `feat/<area>-<short-name>`, `fix/<area>-<short-name>`, `docs/<short-name>`.
3. Read project guidance, relevant architecture decisions and module docs.
4. Write/confirm acceptance criteria and tests.
5. Update OpenAPI/schema/migration design before or with code.
6. Implement the smallest complete vertical slice.
7. Run targeted tests, then full relevant checks.
8. Review the diff for security, query cost, coupling, logging and generated files.
9. Open a PR with evidence; merge only after checks pass.
10. Update roadmap and project memory with verified status.

Avoid long-lived feature branches and giant unreviewable commits. Prefer conventional commits such as `feat(dispatch): reserve rider capacity atomically`.

## 8. Backend-specific quality practices

### Database and transactions
- Use PostgreSQL constraints as the final line of defense.
- Keep transactions short; never wait for rider response or external network calls inside a transaction.
- Use row locks/conditional updates with a documented lock order.
- Add indexes based on query patterns and validate with `EXPLAIN (ANALYZE, BUFFERS)` on representative data.
- Use migrations for all schema changes; do not mutate production schema manually.
- Define idempotency and unique constraints before implementing retries.

### Queues and workers
- Assume at-least-once delivery.
- Every job has a stable identifier/idempotency strategy.
- Re-read authoritative state before mutation.
- Use bounded retry/backoff and surface terminal failures.
- Keep queue payloads small; store references, not large PII snapshots.
- Use transactional outbox to avoid database/queue dual-write loss.
- Gracefully stop workers and allow in-flight work to finish or safely retry.

### Location and dispatch
- Separate latest location from optional historical telemetry.
- Apply coordinate validation, freshness and rider identity checks.
- Use PostGIS for authoritative proximity filtering; use Redis GEO only as a measured acceleration.
- Treat stale riders as offline in the eligibility query itself.
- Reserve capacity transactionally when creating an offer.
- Enforce offer expiry using database/server time on acceptance, not queue punctuality.
- Assert `active_load + reserved_load <= capacity` in tests and operational metrics.

### Webhooks and payment
- Verify exact raw bytes before parsing/trusting payload.
- Enforce timestamp tolerance and constant-time HMAC comparison.
- Deduplicate event IDs with a unique database constraint.
- Validate amount/order mapping; never trust a webhook amount alone.
- Make repeated deliveries safe and record processing outcome.
- Never log secrets, signatures or full sensitive payloads.

### SSE and AI support
- Authenticate and authorize each stream.
- Bound concurrent streams and clean up listeners on disconnect.
- Support event IDs, replay and heartbeat.
- AI tools enforce ownership and return typed facts.
- Model output is not authoritative; unknown/stale facts remain unknown.
- Apply timeouts, budgets, redaction and prompt-injection defenses.

## 9. Test strategy and quality gates

| Test layer | Purpose | Required for |
|---|---|---|
| Unit | State machine, policies, signature parsing, ETA math | Every domain module |
| API/contract | Status codes, schema, exact response shape, errors | Every endpoint |
| Integration | Real Postgres/Redis and transaction behavior | Orders, payments, location, dispatch |
| Race/concurrency | Parallel workers, final capacity, late accept | Dispatch and order state |
| Security | Auth bypass, ownership, replay, rate limits, injection | Every security boundary |
| Load | Throughput, latency, saturation and invariant checks | Location, dispatch, SSE |
| End-to-end | Required user journeys in deployed-like environment | Release candidate |

Required dispatch load scenario: 100 riders and 300 orders over 120 seconds. Report throughput, p50/p95/p99, queue lag, offer outcomes, duplicate assignment count and capacity violations. The expected count for both invariant violations is zero.

The broader production profile must model 50,000 orders/day, peak bursts, 5-second rider pings and realistic SSE subscribers. Document the workload assumptions; average daily volume alone is not a sufficient load test.

## 10. Security review checklist

- [ ] JWT algorithm is explicitly allowlisted; issuer, audience, expiry and key handling are verified.
- [ ] Every route has a role and resource ownership policy.
- [ ] Validation rejects malformed, oversized and unexpected inputs.
- [ ] Idempotency keys are scoped and request-hash checked.
- [ ] SQL uses parameterized queries; no untrusted dynamic SQL fragments.
- [ ] Webhook raw-body HMAC, timestamp tolerance and replay protection are tested.
- [ ] Rate limits protect auth, location, support and evaluator hooks.
- [ ] CORS, TLS, security headers and trusted proxy configuration are explicit.
- [ ] Secrets come from environment/secret manager and are never logged.
- [ ] PII retention, location retention and access are documented.
- [ ] SSE authorization and event replay cannot leak other orders.
- [ ] AI tools enforce authorization independently of model instructions.
- [ ] Dependencies are pinned/locked and vulnerability findings triaged.
- [ ] Evaluation actor provisioning is disabled by default and isolated.

## 11. Performance review checklist

- [ ] Representative data volume and workload profile documented.
- [ ] Hot SQL queries inspected with execution plans.
- [ ] Spatial index and candidate query verified with PostGIS.
- [ ] Connection pools and worker concurrency bounded.
- [ ] Location write amplification and retention controlled.
- [ ] Queue lag, retries and outbox backlog observable.
- [ ] SSE fanout and connection cleanup load-tested.
- [ ] API p50/p95/p99 and error rates measured.
- [ ] Cache has TTL/invalidation and never overrides authoritative state.
- [ ] No performance claim without a reproducible benchmark.

Initial targets are tracked in `docs/ROADMAP.md`; they remain targets until benchmark evidence exists.

## 12. AI-assisted engineering policy

AI tools may help with design, code, tests and review, but generated output is untrusted until verified.

- Provide the relevant source, contract and acceptance criteria; do not ask an agent to “make everything production-ready” without bounded scope.
- Ask agents to inspect existing patterns before changing architecture.
- Require tests for generated behavior, especially security and concurrency.
- Review every migration, authorization policy, SQL query, cryptographic operation and dependency change manually.
- Do not paste real secrets, customer data or production tokens into prompts.
- Do not allow an agent to claim tests passed without actual command output.
- Check diffs for unrelated formatting, generated artifacts, copied code and fabricated documentation.
- Record AI-assisted changes factually in the repository log.
- Keep a human owner accountable for architecture, merge and release decisions.

## 13. Risk register and response

| Risk | Impact | Mitigation / trigger |
|---|---|---|
| Double assignment or capacity overflow | Critical | DB constraints, transactional reservations, race tests; block release on any violation |
| Queue/database dual-write loss | High | Transactional outbox, idempotent publisher and backlog alert |
| Late accept after timeout | High | Durable expiry check inside accept transaction |
| Stale/spoofed rider GPS | High | Rider auth, timestamp validation and 60-second freshness filter |
| Webhook forgery/replay | Critical | Raw-body HMAC, tolerance, constant-time compare, unique event ID |
| Hot spatial query / DB saturation | High | PostGIS indexes, explain plans, bounded pools and measured Redis cache |
| SSE fanout memory growth | Medium/High | Per-user limits, backpressure, heartbeat and disconnect cleanup |
| AI hallucination or data leak | High | Tool-only facts, tool authorization, unknown fallback and redaction |
| Scope creep into frontend/3D | Medium | Mandatory release gates before optional polish |
| Secrets in public history | Critical | Secret scanning, rotation, history audit and deployment secret store |

## 14. Reporting format

At the end of each work session, update the issue/PR with:

- **Goal:** intended outcome.
- **Delivered:** exact behavior/files changed.
- **Verification:** exact commands and pass/fail output.
- **Security:** authorization, validation, secret and privacy impact.
- **Performance:** measured impact or “not measured”.
- **Risks/blockers:** unresolved items and owner/next action.
- **Roadmap:** phase and story status updated only with evidence.

Keep a concise decision log for material trade-offs. Do not use percentages or status badges to imply progress without linked evidence.
