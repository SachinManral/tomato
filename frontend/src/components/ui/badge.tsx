import React from 'react';

export type StatusBadgeVariant = 'placed' | 'accepted' | 'ready' | 'picked-up' | 'delivered' | 'cancelled';

export interface BadgeProps {
  variant?: StatusBadgeVariant;
  className?: string;
  children?: React.ReactNode;
}

export function Badge({ variant = 'placed', className, children, ...rest }: BadgeProps) {
  const variantStyles = {
    placed: 'placed',
    accepted: 'accepted',
    ready: 'ready',
    'picked-up': 'picked-up',
    delivered: 'delivered',
    cancelled: 'cancelled',
  };

  return (
    <span
      className={`status-badge ${variantStyles[variant]} ${className || ''}`}
      {...rest}
    >
      {children}
    </span>
  );
}