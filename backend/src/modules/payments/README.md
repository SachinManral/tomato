# Payments module

Preserve the exact raw body for signature verification. The evaluator signs `${timestamp}.${rawBody}` using HMAC-SHA256 and sends `X-Signature: t=<unix seconds>,v1=<hex>`. Verify timestamp tolerance and compare signatures in constant time. Deduplicate the event ID in PostgreSQL before processing. Configure `PAYMENT_WEBHOOK_SECRET` in deployment; never store it in source control.
