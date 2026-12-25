# Domain events

Suggested typed events: `order.placed`, `payment.succeeded`, `order.accepted`, `order.ready`, `dispatch.offer.created`, `dispatch.offer.expired`, `dispatch.offer.accepted`, `rider.location.updated`, `order.picked_up`, `order.delivered`.

Persist outbox events in the same transaction as the state change that emits them. Do not publish an event before its database transaction commits.
