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

export function useReducedMotion = (): boolean => {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    mq.addEventListener('change', () => setReduced(mq.matches));
    return () => mq.removeEventListener('change', () => setReduced(mq.matches));
  }, []);

  return reduced;
};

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
}: { children: React.ReactNode }) {
  const { environment, isConnected, apiBaseUrl } = useEnvironment();
  const reducedMotion = useReducedMotion();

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
      style={{
        '--color-background':
          environment === 'development' ? '#FFF9E7' : '#FFF9E7',
        '--color-background-secondary':
          environment === 'development' ? '#F5F0D6' : '#F5F0D6',
        '--color-primary': '#1E3932',
        '--color-accent': '#F3B259',
        '--color-text-primary': '#1E3932',
        '--color-text-secondary': '#6B6453',
        '--color-border': '#2D170B',
        '--color-surface': '#FFF9E7',
        '--color-surface-alt': '#F5F0D6',
      }}
    >
      {children}
    </div>
  );
}

export function API_BASE_URL() {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';
}