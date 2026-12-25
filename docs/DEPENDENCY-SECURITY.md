# Dependency Security Assessment

**Date:** 2026-12-25  
**Scope:** `backend/package-lock.json` (`npm audit` and `npm audit --omit=dev`) and `frontend/package-lock.json` (`npm audit`).  
**Policy:** Compatible non-breaking fixes are applied immediately; major-version upgrades (`--force`) are never applied blindly and are documented below with controlled upgrade criteria.

---

## 1. Backend Production Dependencies (`npm audit --omit=dev`)

`npm audit --omit=dev` in `backend/` reports **10 vulnerabilities** (6 moderate, 2 high, 2 critical). None have a non-breaking (`npm audit fix`) resolution; all require controlled major-version upgrades.

| Package | Advisory / Summary | Severity | Direct / Transitive | Exposure & Reachability | Compatible Fix | Decision & Mitigation |
|---|---|---|---|---|---|---|
| `fast-jwt` (`5.0.6`) | `GHSA-hm7r-c7qw-ghp6`, `GHSA-mvf2-f6gm-w987`, `GHSA-rp9m-7r4c-75qg`, `GHSA-cjw9-ghj4-fwxf`, `GHSA-3j8v-cgw4-2g6q`, `GHSA-gmvf-9v4p-v8jc`, `GHSA-x937-hj6v-793p`, `GHSA-8wpc-h4q6-8fxv`, `GHSA-687g-22h4-j4w4`, `GHSA-5hjw-83fp-phq9` (JWT bypass, cache confusion, ReDoS, claim bypass) | **Critical** | Transitive (`@fastify/jwt@9.1.0`) | **Runtime (Unreachable in Phase 0):** JWT auth routes are not registered yet. Becomes **directly reachable in Phase 2** when JWT verification is enabled. | Requires `@fastify/jwt@10.2.10` (major) | **Must upgrade `@fastify/jwt` to `^10.2.10` before enabling JWT auth in Phase 2.** Verify Fastify 5 compatibility and run full JWT issuer/audience/expired/malformed token test suite. |
| `@fastify/static` (`9.3.0`) | `GHSA-8pvw-jcv7-9cmj`, `GHSA-83w8-p2f5-377r` (path traversal / auth bypass via non-canonical URLs) | **High** | Transitive (`@fastify/swagger-ui@5.2.6`) | **Runtime (Low):** Serves static Swagger UI assets at `/docs`. No user-uploaded files or auth-protected static paths exist. | Requires `@fastify/swagger-ui@6.1.5` (major) | **Plan controlled upgrade of `@fastify/swagger-ui` to `^6.1.5` in Phase 1/2** and verify `/docs` rendering and OpenAPI spec serving. |
| `zod` (`3.25.76`) | `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized constrained collections) | **High** | Direct (`zod@^3.24.1`) | **Runtime (Low in Phase 0):** Currently used only at startup (`envSchema.safeParse(process.env)`). Becomes reachable on untrusted request bodies if used for request validation later. | Requires `zod@4.6.7` (major) | **Mitigated in Phase 0** (only validates trusted/bounded process env). Evaluate migration to `zod@4` (or keep Fastify AJV schemas with `maxItems`/`bodyLimit` for HTTP routes) before Phase 1/3. |
| `cron-parser` (`4.9.0`) | `GHSA-r9w7-75q6-r884` (unbounded cron field expansion DoS) | **Moderate** | Transitive (`bullmq@5.81.6`) | **Runtime (Unreachable in Phase 0):** BullMQ workers/repeatable jobs are not registered in Phase 0. | Requires `bullmq@6.9.1` (major) | **Do not expose user-controlled cron strings.** Evaluate `bullmq@6` upgrade in Phase 6 before worker deployment. |
| `semver` (`7.8.5`) | `GHSA-rfgr-cjwv-66j6` (ReDoS in range parsing) | **Moderate** | Transitive (`bullmq@5.81.6`, `fastify@5.12.10`) | **Runtime (Low):** Not invoked on untrusted user input. | Requires `bullmq@6.9.1` (major) | Accept risk for Phase 0; re-evaluate during Phase 6 BullMQ upgrade. |
| `glob` (`13.0.7`) / `minimatch` (`10.2.6`) | `GHSA-3g3m-2fjr-6pw4`, `GHSA-qxr8-q827-836c`, `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | **Moderate** | Transitive (`@fastify/swagger-ui` → `@fastify/static` → `glob` → `minimatch`) | **Runtime (Low):** Only used with static internal Swagger UI patterns, never untrusted user globs. | Resolved with `@fastify/swagger-ui@6.1.5` | Tracked with `@fastify/swagger-ui` upgrade. |

---

## 2. Backend Development-Only Dependencies (`npm audit` delta)

In addition to the 10 production items above, `npm audit` reports **8 dev-only vulnerabilities** (total 18: 10 moderate, 2 high, 6 critical):

| Package | Severity | Direct / Transitive | Exposure | Decision |
|---|---|---|---|---|
| `tinypool` (`<=2.1.1`) | **Critical** | Transitive (`vitest@2.1.9`) | **Dev/CI only** (not in production `dist/` or `npm ci --omit=dev`). | Plan controlled `vitest` upgrade after Phase 0; test runner only. |
| `@vitest/mocker`, `esbuild`, `test-exclude`, `glob@10`, `minimatch@9` | **Moderate** | Transitive (`vitest@2.1.9`, `@vitest/coverage-v8@2.1.9`) | **Dev/CI only**. | Plan controlled `vitest` + `@vitest/coverage-v8` upgrade together. |

---

## 3. Frontend Dependencies (`frontend/npm audit`)

Removed unused 3D runtime/type packages (`@react-three/fiber`, `@react-three/drei`, `three`, `@types/three`) that caused React 19 peer-dependency conflicts during `npm ci`.

Remaining `npm audit` findings in `frontend/` (**2 vulnerabilities**: 1 moderate, 1 high):

| Package | Advisory / Summary | Severity | Direct / Transitive | Exposure & Reachability | Compatible Fix | Decision |
|---|---|---|---|---|---|---|
| `postcss` (`8.4.31` bundled under `next@15.5.31`) | `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` (XSS via CSS stringify / `sourceMappingURL` path traversal) | **High** (reports 1 moderate + 1 high) | Transitive (`next@15.5.31`) | **Build-time only:** Next.js compiles trusted repository CSS (`src/app/globals.css`) during `next build`; no untrusted user CSS is processed. | Requires `next@16.5.3` (major) | **Defer Next.js 16 major upgrade** until Phase 11 (frontend integration). Risk is mitigated because CSS inputs are static repository files. |

---

## 4. Transport Security Note (PostgreSQL & Redis)

- Local development uses `postgresql://` and `redis://` over Docker Compose (`127.0.0.1`).
- In production deployments (`NODE_ENV=production`), `DATABASE_URL` should enforce TLS (`?sslmode=require` or `verify-full`) and `REDIS_URL` should use `rediss://` when traversing untrusted networks.
