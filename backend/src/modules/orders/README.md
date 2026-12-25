# Orders module

Own order creation, idempotency, reads and state transitions. Keep the status machine in a single domain policy. Persist idempotency key, actor scope, request hash and original response under a unique constraint. Emit outbox events in the same transaction as status changes.
