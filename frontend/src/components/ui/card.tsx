import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  light?: boolean;
}

export function Card({ className, light = false, children, ...rest }: CardProps) {
  const classes = `card ${light ? 'light' : ''} ${className || ''}`;

  return <div className={classes} {...rest}>{children}</div>;
}