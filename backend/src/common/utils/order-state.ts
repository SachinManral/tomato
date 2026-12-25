import { AppError } from '../errors/app-error.js';

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

/** Keep transition policy centralized. Cancellation cutoffs/roles must be enforced by the caller's policy. */
export function assertOrderTransition(current: OrderStatus, next: OrderStatus): void {
  if (!transitions[current].includes(next)) {
    throw new AppError(
      'INVALID_ORDER_TRANSITION',
      `Cannot move order from ${current} to ${next}`,
      409,
    );
  }
}
