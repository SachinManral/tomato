import type { Metadata } from 'next';
import { AppShell } from '@/components/layout/AppShell';
import { ApiProvider } from '@/components/providers/ApiProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'Tomato Live — Good food, always in motion',
  description: 'A thoughtful operations workspace for food orders, rider dispatch and delivery journeys.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <ApiProvider>
          <AppShell>{children}</AppShell>
        </ApiProvider>
      </body>
    </html>
  );
}
