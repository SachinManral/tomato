# Tomato Live frontend

Next.js App Router operations workspace for Tomato Live.

## Routes

- `/` — overview, service health/readiness, illustrated city and operational shortcuts.
- `/dispatch` — dispatch workflow and operating rules.
- `/orders` — authorized order lookup and status actions.
- `/riders` — pending offers, offer acceptance and one-shot location updates.
- `/tracking` — order lookup and current live-stream availability.

## Local setup

```bash
cd frontend
cp .env.example .env.local
npm ci
npm run dev
```

Set `NEXT_PUBLIC_API_BASE_URL` to your backend origin. It defaults to `http://localhost:4000`.

## API session

Use the Connect API control to enter an existing actor ID, role and bearer token. Credentials remain in React memory and are cleared on refresh or disconnect. The UI does not provision evaluator actors.

## Current backend boundaries

The frontend uses registered endpoints only: `/health`, `/ready`, `/api/orders/:id`, `/api/orders/:id/status`, `/api/riders/:id/offers`, `/api/riders/:id/offers/:offerId/accept`, and `/api/riders/:id/location`.

The backend does not yet expose a general order list, rider roster, dispatch queue listing, tracking SSE, ETA, AI support, or standard login/registration. The city is an illustrative SVG, not live GPS or WebGL 3D.

## Validation

```bash
npm ci
npm run lint
npm run typecheck
npm run build
```

A successful build does not substitute for browser runtime, responsive and accessibility checks.
