# Frontend components

The App Router remains intentionally thin. Current application components are organized by responsibility:

- `layout/` — shared application shell and navigation.
- `dashboard/` — overview and system-readiness composition.
- `orders/` — order lookup and status actions.
- `pages/` — dispatch, rider and tracking page composition.
- `providers/` — in-memory API session context.
- `ui/` — small reusable visual primitives where they are shared by multiple areas.

Keep API contracts and shared types in `src/lib/` and `src/types/`. Avoid introducing a parallel feature architecture for components already owned by these domain folders. All controls must have real behavior and accessible loading, error and disabled states.
