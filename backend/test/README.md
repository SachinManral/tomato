# Backend tests

- `unit/`: state-machine, validators, signature verification, ETA and support-tool policy tests.
- `integration/`: database transaction, webhook replay, dispatch race and SSE tests.

Do not treat mocks as proof of database race safety. Dispatch invariant tests must exercise PostgreSQL constraints/transactions.
