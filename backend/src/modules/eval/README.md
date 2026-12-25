# Evaluation hooks

`POST /api/eval/actors` is not registered unless `EVAL_ENABLED=true`. Production startup additionally requires `EVAL_ALLOWED_IPS` and a Redis connection; the endpoint uses an exact IPv4/IPv6 peer-address allowlist and Redis-backed rate limiting (10 requests per minute per peer IP). No forwarded IP header is trusted by the API. If deployed behind a proxy, the configured address is the peer seen by Fastify; enforce client network restrictions at the trusted ingress as well.

The strict request accepts at most 150 riders, 50 restaurants, 500 customers, and 600 actors total; rider capacity is 1–20. Body size is capped at 8 KiB. Actors and profiles are created atomically. Rider locations are seeded as WGS 84 geography points; restaurant latitude/longitude use the existing profile columns. Tokens are signed before persistence but returned only after commit. Admin actors are never provisioned here.

Development may enable the endpoint without an allowlist, but any configured list is always enforced. CI enables it only inside the integration test process and uses loopback addresses. Production deployments must explicitly set both `EVAL_ENABLED=true` and a comma-separated exact IP allowlist. Leave it disabled for normal deployments.
