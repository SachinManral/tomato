# Tomato Live frontend

Next.js App Router operations workspace for Tomato Live. It consumes the backend APIs and labels unavailable operations rather than fabricating data.

## Routes

- `/` — editorial overview, API/PostgreSQL/Redis readiness, food imagery and animated procedural WebGL city.
- `/dispatch` — dispatch lifecycle, system rules, specific order lookup and an illustrative city view.
- `/orders` — live restaurant/menu browsing, customer order creation, order lookup and authorized status transitions.
- `/riders` — rider-owned pending offers, offer acceptance and opt-in location pings.
- `/tracking` — authorized order lookup and tracking-channel availability.

## Local setup

```bash
cd frontend
cp .env.example .env.local
npm ci
npm run dev
```

Set `NEXT_PUBLIC_API_BASE_URL` to the backend origin. It defaults to `http://localhost:4000`.

## API session and authentication

The backend does not currently provide normal login, registration or public JWT issuance. Use **Connect API** to provide an existing active actor UUID, role and bearer token. Credentials stay in React memory and are cleared by refresh or disconnect. Evaluator actor provisioning is not exposed in the product UI.

## Backend integration

Public, read-only catalogue endpoints:

- `GET /api/catalog/restaurants` — active restaurants.
- `GET /api/catalog/restaurants/:id/menu` — available menu items and server-returned prices.

Authenticated order and rider endpoints:

- `POST /api/orders` with `Idempotency-Key` — customer-only order creation. The backend validates availability and recalculates prices from trusted database records.
- `GET /api/orders/:id` — owner/restaurant/admin-authorized order lookup.
- `POST /api/orders/:id/status` — backend-enforced transitions and payment gate.
- `GET /api/riders/:id/offers` — rider/admin offer lookup.
- `POST /api/riders/:id/offers/:offerId/accept` — matching rider accepts a pending offer.
- `POST /api/riders/:id/location` — validated rider GPS update.
- `GET /health` and `GET /ready` — service and dependency readiness.

Payment is processed through the signed server-to-server webhook. The frontend never receives `PAYMENT_WEBHOOK_SECRET` and cannot mark an order paid.

## Procedural 3D city

The city is a procedural WebGL 1 scene built locally without adding a 3D package dependency. It contains low-poly buildings, roads, trees, a restaurant landmark, a route and an animated rider marker. The city and marker are illustrative and are not live GPS or a geographic map.

The scene caps device pixel ratio, pauses off-screen and when the browser tab is hidden, respects `prefers-reduced-motion`, releases WebGL resources on unmount and falls back to CSS artwork when WebGL is unavailable or lost.

## Backend boundaries

The API still has no normal login/token issuance, general order list, rider roster, dispatch queue/worker telemetry, SSE tracking stream, verified ETA or AI support route. The frontend cannot offer a fully self-serve public customer checkout until authentication and payment initiation are implemented. Those gaps are surfaced rather than faked.

## Validation

```bash
npm ci
npm run lint
npm run typecheck
npm run build
```

A successful build does not substitute for browser runtime, responsive, accessibility and WebGL checks.
