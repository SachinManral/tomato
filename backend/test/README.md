# Backend tests

- `unit/`: environment parsing, JWT authentication and authorization policy, migration logic, lifecycle, error handling, and Fastify application tests.
- `integration/`: PostgreSQL/PostGIS migrations and core schema, evaluator actor transaction/profile/token behavior, plus PostgreSQL/Redis readiness checks.

## Integration test services

Integration tests load `backend/.env` through `dotenv/config`. They require these environment variables even when an individual test does not use every service:

- `DATABASE_URL`
- `REDIS_URL`
- `JWT_SECRET` (at least 32 characters)
- `PAYMENT_WEBHOOK_SECRET` (at least 16 characters)

Start the documented local services from the repository root:

```powershell
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps
```

The compose file uses PostgreSQL 16 with PostGIS 3.4 and Redis 7. Its PostgreSQL defaults match `backend/.env.example`. The CI workflow uses the same service versions but a separate CI-only PostgreSQL password. If `localhost:5432` is already occupied, identify that service before changing credentials or stopping it; do not remove or reinitialize a database volume to fix an authentication error.

The migration and core-schema integration tests create uniquely named PostgreSQL schemas and drop those schemas in cleanup hooks. They do not apply repository migrations to `public`. The infrastructure integration test connects to PostgreSQL/PostGIS and Redis but does not write application data. These tests use the database named by `DATABASE_URL`; point it at a disposable local/test database, not a shared or production database.

The evaluator integration test temporarily enables `EVAL_ENABLED` in its parsed test environment and limits requests to loopback. It verifies provisioning against the real database and uses distinct loopback peer IPs to isolate route-limit assertions while exercising the shared Redis store. Cleanup removes only actor IDs returned by that test. Ordinary test files keep evaluator provisioning disabled.

`npm run db:migrate`, `npm run db:migrate:status`, and `npm run db:migrate:verify` use the `public` schema unless explicitly configured otherwise by the command implementation. In particular, `db:migrate` changes the database schema; only run it against a database intended for the application. Never use `db:reset:dev` against an unknown database.

Run the integration suite after services report healthy:

```powershell
Set-Location backend
npm run test:integration
```

Do not treat mocks as proof of database race safety. Any future dispatch invariant tests must exercise PostgreSQL constraints and transactions.
