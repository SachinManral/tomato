import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Tomato Live — Dispatch Control',
  description: 'Real-time order dispatch and rider operations.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
