# API contract (evaluation-sensitive)

All paths below are exact. Use `/api` as the route prefix. JSON errors use one consistent envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "A human-readable explanation",
    "request_id": "req_...",
    "details": []
  }
}
```

## Authentication

Use HS256 JWT bearer tokens with claims `sub` (actor UUID), `role` (`customer`, `restaurant`, `rider`, or `admin`), unique `jti`, configured `iss`/`aud`, `iat`, and `exp`. `JWT_TOKEN_TTL_SECONDS` defaults to 3600 and is bounded to 60–86400 seconds. Every protected request verifies the signature, algorithm, issuer, audience, expiry, actor existence, active state, and database role. Authorization compares the authenticated actor ID to the resource owner; a role alone does not grant cross-actor access. No public registration or password-login route is defined.

Authentication failures use the shared error envelope with `AUTHENTICATION_REQUIRED`, `INVALID_TOKEN`, `ACTOR_NOT_FOUND`, `ACTOR_INACTIVE`, or `ACTOR_ROLE_MISMATCH`. Role and ownership failures use `FORBIDDEN_ROLE`, `ADMIN_REQUIRED`, or `RESOURCE_FORBIDDEN`.

Production requires a `JWT_SECRET` with at least 43 characters of secret material. Keep it in the deployment secret store. Rotating the secret invalidates outstanding tokens signed with the old value. The evaluator endpoint is disabled unless `EVAL_ENABLED=true`.

## Required endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/orders` | customer | Create order; requires `Idempotency-Key` header |
| POST | `/api/orders/:id/status` | restaurant/admin (policy-controlled) | Request legal state transition |
| POST | `/api/riders/:id/location` | matching rider/admin | Ingest latest rider coordinates |
| POST | `/api/riders/:id/offers/:offerId/accept` | matching rider | Accept offer before expiry |
| GET | `/api/orders/:id` | owner/authorized role | Return order; JSON must include `id`, `status`, `total` |
| GET | `/api/orders/:id/track` | owner/authorized role | SSE tracking stream |
| GET | `/api/riders/:id/offers` | matching rider/admin | Pending offers in exact shape below |
| POST | `/api/payments/webhook` | signed webhook | Verify and process mock payment event |
| POST | `/api/support/ask` | authenticated user | Tool-grounded order support and delay classification |
| POST | `/api/eval/actors` | eval flag + protected environment | Provision test actors; exact shape below |

## Idempotent order creation

- Header: `Idempotency-Key: <opaque-client-key>`.
- Scope key by authenticated customer and operation.
- Store a hash of normalized request. Same key + same hash returns the original response; same key + different hash returns `409 IDEMPOTENCY_KEY_REUSED`.
- Unique constraint is required; do not rely on an in-memory cache.

## Order status request and ownership policy

`POST /api/orders/:id/status` accepts `{ "newStatus": "ACCEPTED" }`. Unknown body properties are rejected. The owning restaurant may accept a paid order and mark it READY; an admin performs PICKED_UP and DELIVERED until rider assignments exist; the owning restaurant or an admin may cancel only while payment is PENDING. Repeating the current status is an authorized no-op and does not append another event.

Restaurant ownership is resolved by joining the restaurant profile to its authenticated actor, not by comparing a profile UUID to an actor UUID. Riders are denied order reads and status changes until assignment exists. Customers may read only their own orders and cannot change status.

## State machine

Main forward path: `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`.

Cancellation rules must be centralized, permission-aware and explicit. The current brief does not define all cancellation cutoffs, so document and test the chosen policy before implementation. Reject all unlisted transitions with `409 INVALID_ORDER_TRANSITION`.

Payment is a gate: order must not become ACCEPTED until payment succeeds. Recommended internal payment states: `PENDING`, `SUCCEEDED`, `FAILED`, `REFUNDED`; these are separate from the externally required order status sequence.

## Rider offers

`GET /api/riders/:id/offers` is available to the matching authenticated rider or an admin. It returns only pending offers whose durable `expires_at` is still in the future:

```json
{
  "offers": [
    { "offer_id": "123e4567-e89b-12d3-a456-426614174000", "order_id": "123e4567-e89b-12d3-a456-426614174001" }
  ]
}
```

The response contains exactly the `offers` array and the `offer_id`/`order_id` fields. Offer creation, acceptance and expiry progression are implemented in Phase 6.

## Rider location

`POST /api/riders/:id/location` accepts:

```json
{ "lat": 28.47, "lng": 77.50, "heading": 90, "speed_mps": 5.2, "recorded_at": "2026-12-25T12:00:00.000Z" }
```

The authenticated rider may update only their own profile; admins may update a rider profile explicitly. `lat` and `lng` are required and bounded to latitude [-90, 90] and longitude [-180, 180]. `heading` is optional in [0, 360), `speed_mps` is optional in [0, 100], and `recorded_at` is an optional RFC 3339 timestamp.

The request body is limited to 1 KiB. When `recorded_at` is omitted, the server uses its current time. Samples older than the configured rider freshness window (60 seconds by default) or more than 30 seconds in the future are rejected. A timestamp that is not newer than the last stored sample is rejected with `409 OUT_OF_ORDER_LOCATION`; rejected samples do not update `last_seen_at`. The server sets `last_seen_at` at receipt time, so client clocks cannot extend presence. Successful ingestion returns `202` with `accepted`, `location_recorded_at` and `last_seen_at`.

Dispatch eligibility must always check `last_seen_at` against server time. Riders without a ping for 60 seconds are offline.


## Payment webhook

- Path: `POST /api/payments/webhook`.
- Header: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>`.
- Secret env var: `PAYMENT_WEBHOOK_SECRET`. Its value belongs exclusively in deployment secrets; never publish it in a repository, example file, or client bundle. Production requires at least 32 characters of signing material.
- Timestamp tolerance: `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` defaults to 300 seconds and accepts configured values from 1 to 900 seconds.
- Signed message bytes: the exact UTF-8 byte sequence `${t}.${rawRequestBody}`; the handler captures the route body as bytes and verifies it before JSON parsing.
- Supported event types: `payment.succeeded` and `payment.failed`. `data.amount` is a non-negative integer in the order currency's minor units (paise for INR). `data.currency` is optional for compatibility; when supplied, it must match the order currency.
- Example body:

```json
{
  "id": "evt_123",
  "type": "payment.succeeded",
  "data": { "order_id": "123e4567-e89b-12d3-a456-426614174000", "amount": 24900 }
}
```

Validate event ID, type, order ID, amount and optional currency. Verify signature before parsing/trusting event data. Apply timestamp tolerance and constant-time HMAC comparison. Deduplicate `id` with a database unique constraint. The same event ID and same normalized data return a duplicate acknowledgement; reusing an event ID with different data returns `409 WEBHOOK_EVENT_ID_REUSED`. Each unique event is retained in the payment ledger and processed in the same transaction as payment status, order payment status and outbox changes. Success may supersede an earlier failure; a late failure never downgrades a successful payment. If success arrives after cancellation, the payment ledger records the successful charge, the order remains CANCELLED, and the outbox emits `payment.succeeded_after_cancellation` for downstream refund/reconciliation work. Refunded-event handling is outside this phase.

## Evaluation actors

Enabled only when `EVAL_ENABLED=true`:

`POST /api/eval/actors`

Request:

```json
{
  "riders": 2,
  "restaurants": 1,
  "customers": 2,
  "near": { "lat": 28.47, "lng": 77.50 },
  "rider_capacity": 2
}
```

Response shape (keep keys and nesting exactly):

```json
{
  "riders": [{ "id": "...", "token": "...", "capacity": 2 }],
  "restaurants": [{ "id": "...", "token": "..." }],
  "customers": [{ "id": "...", "token": "..." }]
}
```

Protect this hook from public abuse; enable only on the dedicated evaluator deployment and rate-limit it.

Provisioning bounds are 150 riders, 50 restaurants, 500 customers, 600 total actors per request, and rider capacity 1–20. Request bodies are capped at 8 KiB; unknown properties are rejected. Zero actor counts are valid. Production requires `EVAL_ALLOWED_IPS`, a comma-separated list of exact IPv4/IPv6 peer addresses. CIDR ranges are not accepted. Any configured list is enforced in every environment. Fastify does not trust forwarded IP headers, so deployments behind a proxy must also restrict access at the trusted ingress. A Redis-backed route limit allows 10 requests per minute per peer IP.

Rider actor/profile and initial WGS 84 geography location, restaurant actor/profile and customer actor rows are inserted in one transaction. Restaurant fixtures use clearly labeled evaluator names and addresses. Tokens are returned only after commit. Admin actors are not provisioned. The feature requires the forward-only migration `003_rider_initial_locations.sql`.

Configuration behavior:

- Development: disabled by default; when explicitly enabled, an allowlist is optional but enforced if set.
- CI: integration tests enable it inside the test process, allow loopback peer addresses, and use real PostgreSQL/PostGIS and Redis services.
- Production/evaluation deployment: startup rejects `EVAL_ENABLED=true` without `EVAL_ALLOWED_IPS`; Redis is required for rate limiting. Leave the flag false outside a dedicated evaluation environment.

## Support ask

Suggested request:

```json
{ "question": "Where is my order?", "order_id": "order_456" }
```

The model must use tools backed by the authenticated actor's real order data. If data is unavailable or stale, say so. “Why is it late?” must use actual timeline facts and a delay classifier; the classifier must expose its evidence and uncertainty to ops. No hallucinated status or coordinates.
