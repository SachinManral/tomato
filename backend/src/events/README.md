# Domain events & outbox publisher

Committed domain events are persisted in `outbox` inside the same PostgreSQL transaction as the state change that emits them.

`OutboxPublisher` (`src/events/outbox-publisher.ts`) polls unpublished rows in bounded batches using `FOR UPDATE SKIP LOCKED` with a short claim lease (`locked_until`), releases DB locks before Redis/BullMQ calls, and routes:

- `order.status.transition` (`new_status === 'READY'`) → `dispatch-order` (`dispatch_<orderId>_v<version>`)
- `order.offer.expired` (`order_still_ready === true`) → `dispatch-order` (`dispatch_<orderId>_after_<offerId>`)

Known audit-only events (`order.created`, `order.assigned`, `payment.succeeded`, `payment.failed`, `payment.refunded`) are explicitly acknowledged; unhandled event types log a warning.
