# Tomato Live frontend

Tomato Live's frontend is a Next.js App Router application for operations staff.

## Routes

- `/` — overview, API liveness/readiness, editorial city illustration and operations links.
- `/dispatch` — dispatch lifecycle and verified operating rules.
- `/orders` — authorized lookup by order UUID and role-aware status actions.
- `/riders` — rider pending offers, offer acceptance and one-shot geolocation updates.
- `/tracking` — order lookup and an explicit status for the not-yet-registered SSE channel.

## Local setup

```bash
cd frontend
cp .env.example .env.local
npm ci
npm run dev
```

Set `NEXT_PUBLIC_API_BASE_URL` to the backend origin. The default is `http://localhost:4000`.

## API session

Use **Connect API** in the header to enter an existing actor ID, role and bearer token. These credentials stay in React memory; they are not written to local storage, cookies or URLs and are cleared by a page refresh or disconnect.

The frontend calls only routes currently registered by the backend:

- `GET /health`
- `GET /ready`
- `GET /api/orders/:id`
- `POST /api/orders/:id/status`
- `GET /api/riders/:id/offers`
- `POST /api/riders/:id/offers/:offerId/accept`
- `POST /api/riders/:id/location`

There is no order-list, rider-roster, dispatch-queue, tracking SSE or support endpoint in the running API yet. The UI does not invent records, route positions or ETA values to fill those gaps.

## Visual system and assets

The interface follows D-007: warm cream, forest green, amber and espresso, with Bebas Neue, Cormorant Garamond, DM Sans and DM Mono. Existing food photography is used as editorial context. Existing local SVG search artwork is used in the order lookup control. Promotional badges and unrelated product imagery are intentionally excluded from operational data views.

The city scene is an original inline isometric SVG illustration. It is labelled illustrative and does not represent live GPS positions.

## Verification

```bash
npm run lint
npm run typecheck
npm run build
```

Check the production build in a browser as well as `next dev`. A successful build does not by itself rule out a stale-chunk or deployment-version Webpack runtime error.
