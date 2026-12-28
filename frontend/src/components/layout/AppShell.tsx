import React from 'react';

export default function AppShell({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen font-sans antialiased bg-background">
      <div className="max-w-7xl mx-auto p-6 md:p-8 lg:p-12">
        <header className="mb-8">
          <h1 className="text-5xl font-bold text-primary margin-0">
            Tomato Live
          </h1>
          <p className="text-text-secondary margin-4">
            Order Dispatch and Live Tracking System
          </p>
        </header>

        <main className="prose lg:prose-lg">{children}</main>
      </div>
    </div>
  );
}