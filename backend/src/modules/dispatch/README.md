# Dispatch module

Dispatch is an asynchronous queue consumer. It must not execute in an HTTP request handler. Nearest-rider ordering is only candidate ranking; eligibility and capacity reservation must be rechecked atomically in PostgreSQL. Offer TTL is 30 seconds. Late accept is rejected by comparing durable status and `expires_at` against server time.
