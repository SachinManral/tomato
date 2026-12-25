# Dependency Security Assessment

**Date:** 2026-12-25
**Backend lockfile:** `backend/package-lock.json`
**Audit commands:** `npm audit` and `npm audit --omit=dev` from `backend/`
**Policy:** Apply compatible fixes normally. For major upgrades, inspect compatibility, update lockfiles through npm, and run the backend validation suite. Do not use `npm audit fix --force` or suppress advisories.

## Backend audit results

Both fresh backend audit commands reported **0 vulnerabilities** after the Phase 2 dependency updates.

| Package                          | Locked version | Reason and review                                                                                                                                                                        |
| -------------------------------- | -------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@fastify/jwt`                   |      `10.2.10` | Fastify 5 compatible; replaces the vulnerable `fast-jwt` chain. JWT verification is pinned to HS256, issuer, and audience.                                                               |
| `@fastify/swagger-ui`            |        `6.1.5` | Fastify 5 compatible; upgrades `@fastify/static` beyond the documented path traversal and route guard advisories. `/docs` remains registered and is covered by application tests.        |
| `zod`                            |        `4.6.7` | Patched release for the constrained collection memory exhaustion advisory. Evaluator request validation uses bounded Fastify JSON schemas and an 8 KiB body limit.                       |
| `@fastify/rate-limit`            |       `11.3.1` | Fastify 5 compatible. The evaluator route uses the existing Redis connection for shared rate-limit storage.                                                                              |
| `bullmq`                         |        `6.9.1` | Controlled major upgrade clears the documented `cron-parser` and associated `semver` findings. No worker implementation exists yet; validate queue APIs when Phase 6 introduces workers. |
| `vitest` / `@vitest/coverage-v8` |        `5.1.2` | Matched patched releases resolve the prior critical `tinypool` issue and Vitest mocker advisories.                                                                                       |
| `vite`                           |        `6.4.6` | Compatible Vite line for Vitest 5.1.2 and patched beyond the audited esbuild advisory range.                                                                                             |

The backend dependency audit was rerun after package installation. It found no remaining production or development advisories. The lockfile contains the resolved versions above; a clean `npm ci` and the backend test suite remain required release checks.

## Frontend dependencies

Phase 2 did not change frontend dependencies. Fresh `npm audit` and `npm audit --omit=dev` runs from `frontend/` report **2 vulnerabilities (1 moderate, 1 high)** in `postcss@8.4.31`, pulled by `next@15.5.31`. The findings are GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-fxqj-rqcc-2cmp, and GHSA-r28c-9q8g-f849. npm reports the fix through `next@16.5.3`, a major upgrade; that frontend migration remains separate from Phase 2. Current CSS inputs are repository-controlled, but the advisories remain open and must be addressed before frontend release.

## Transport security

- Local development uses PostgreSQL and Redis on loopback through `infra/docker-compose.yml`.
- Production `DATABASE_URL` should enforce TLS (`sslmode=require` or `verify-full`), and `REDIS_URL` should use `rediss://` when traversing untrusted networks.
- `JWT_SECRET` is deployment-managed, requires at least 43 characters in production, and must never be committed or logged. Rotating it invalidates all outstanding tokens signed with the previous value.
