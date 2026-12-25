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

Use JWT bearer tokens. Roles: `customer`, `restaurant`, `rider`, `admin`. Every resource lookup must enforce ownership/role policy. The evaluator actor endpoint is disabled unless `EVAL_ENABLED=true`.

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

## State machine

Main forward path: `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`.

Cancellation rules must be centralized, permission-aware and explicit. The current brief does not define all cancellation cutoffs, so document and test the chosen policy before implementation. Reject all unlisted transitions with `409 INVALID_ORDER_TRANSITION`.

Payment is a gate: order must not become ACCEPTED until payment succeeds. Recommended internal payment states: `PENDING`, `SUCCEEDED`, `FAILED`, `REFUNDED`; these are separate from the externally required order status sequence.

## Rider offers

`GET /api/riders/:id/offers` response:

```json
{
  "offers": [
    { "offer_id": "offer_123", "order_id": "order_456" }
  ]
}
```

Offer expiry is 30 seconds from `created_at` (server clock). An expired or superseded offer cannot be accepted, even if its timeout queue job has not run yet. Return `409 OFFER_EXPIRED` or a similarly stable documented code.

## Rider location

Suggested request body:

```json
{ "lat": 28.47, "lng": 77.50, "heading": 90, "speed_mps": 5.2, "recorded_at": "2026-12-25T12:00:00.000Z" }
```

The `lat`/`lng` properties are required; additional telemetry is optional. Enforce coordinate bounds and server-side staleness rules. Riders without a ping for 60 seconds are ineligible/offline.

## Payment webhook

- Path: `POST /api/payments/webhook`.
- Header: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>`.
- Signed message bytes: UTF-8 `${t}.${rawRequestBody}`.
- Secret env var: `PAYMENT_WEBHOOK_SECRET`. The evaluation deployment must set it to `whsec_aiopen_r2_test`; never publish it in a public repository or client bundle.
- Example body:

```json
{
  "id": "evt_123",
  "type": "payment.succeeded",
  "data": { "order_id": "order_456", "amount": 24900 }
}
```

Validate event ID, type, order ID and amount. Verify signature before parsing/trusting the event. Apply timestamp tolerance. Deduplicate `id` with a database unique constraint. Same event replay must not repeat order state changes.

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

## Support ask

Suggested request:

```json
{ "question": "Where is my order?", "order_id": "order_456" }
```

The model must use tools backed by the authenticated actor's real order data. If data is unavailable or stale, say so. “Why is it late?” must use actual timeline facts and a delay classifier; the classifier must expose its evidence and uncertainty to ops. No hallucinated status or coordinates.
