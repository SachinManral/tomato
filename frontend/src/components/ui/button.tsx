import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({ className, variant = 'primary', children, ...rest }: ButtonProps) {
  const baseClasses = 'btn';

  const variantClasses = {
    primary: 'primary',
    secondary: 'secondary',
    ghost: 'ghost',
  };

  return (
    <button
      className={`${baseClasses} ${variantClasses[variant]} ${className || ''}`}
      {...rest}
    >
      {children}
    </button>
  );
}