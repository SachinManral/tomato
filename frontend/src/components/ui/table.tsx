import React from 'react';

export interface TableProps extends React.HTMLAttributes<HTMLTableElement> {
  striped?: boolean;
}

export function Table({ className, striped = false, children, ...rest }: {
  className?: string;
  striped?: boolean;
  children: React.ReactNode;
}) {
  const stripedClass = striped ? 'table-striped' : '';
  const baseClassName = ['table', stripedClass, className || ''].filter(Boolean).join(' ').trim();
  return (
    <table className={baseClassName} {...rest}>
      {children}
    </table>
  );
}