import React, { useEffect, useState } from 'react';

export function useEnvironment() {
  const [environment, setEnvironment] = useState<'development' | 'production'>(
    'development',
  );
  const [isConnected, setIsConnected] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState<string>('');

  useEffect(() => {
    const checkEnv = () => {
      const url =
        typeof window !== 'undefined' ? window.location.origin : '';
      setEnvironment(
        url.includes('localhost') || url.includes('127.0.0.1')
          ? 'development'
          : 'production',
      );
    };
    checkEnv();
  }, []);

  return { environment, isConnected, apiBaseUrl };
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    mq.addEventListener('change', () => setReduced(mq.matches));
    return () => mq.removeEventListener('change', () => setReduced(mq.matches));
  }, []);

  return reduced;
}

export function dotSvg(className: string) {
  return (
    <svg
      className={className}
      width={8}
      height={8}
      role="img"
      aria-hidden="true"
    >
      <circle cx="4" cy="4" r="4" fill="currentColor" />
    </svg>
  );
}

export function EnvironmentProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { environment } = useEnvironment();

  const ActorRole = ['customer', 'restaurant', 'rider', 'admin'] as const;

  const [actor, setActor] = useState<{
    id: string;
    role: (typeof ActorRole)[number];
  } | null>(null);

  const connect = (role: (typeof ActorRole)[number], id: string, token: string) => {
    // Token kept only in memory for the active session
    setActor({ id, role });
  };

  const disconnect = () => {
    setActor(null);
  };

  return (
    <div
      className="min-h-screen font-sans antialiased"
    >
      {children}
    </div>
  );
}

export function API_BASE_URL() {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';
}