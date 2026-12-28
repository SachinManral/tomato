# Feature organization

The current frontend organizes application behavior under `src/components/` by responsibility (`dashboard/`, `orders/`, `pages/`, `layout/` and `providers/`). This directory is not currently an active feature-module architecture. Do not add duplicate route implementations here; keep App Router entry points in `src/app/` thin and reuse the domain components.
