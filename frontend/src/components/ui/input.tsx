import React from 'react';

export interface InputBaseProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: React.ReactNode;
  placeholder?: string;
  error?: string;
}

export interface TextareaBaseProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: React.ReactNode;
  placeholder?: string;
  error?: string;
}

export function Input({ type, label, placeholder, error, className, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { label?: React.ReactNode; placeholder?: string; error?: string }) {
  return (
    <div className="form-group">
      {label !== false && <label className="form-label">{label}</label>}
      <input
        type={type}
        placeholder={placeholder}
        className={`form-input ${className || ''}`}
        {...rest}
      />
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}

export function Textarea({ label, placeholder, error, className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: React.ReactNode; placeholder?: string; error?: string }) {
  return (
    <div className="form-group">
      {label !== false && <label className="form-label">{label}</label>}
      <textarea
        placeholder={placeholder}
        className={`form-textarea ${className || ''}`}
        {...rest}
      />
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}