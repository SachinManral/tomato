"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiFetch } from '@/lib/api';
import type { ActorRole } from '@/types/domain';

interface ApiSession {
  baseUrl: string;
  actorId: string;
  role: ActorRole;
  token: string;
}

interface ApiContextValue {
  session: ApiSession;
  sessionConfigured: boolean;
  updateSession: (next: ApiSession) => void;
  disconnect: () => void;
  request: <T,>(path: string, init?: RequestInit) => Promise<T>;
}

const defaultSession: ApiSession = {
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000',
  actorId: '',
  role: 'admin',
  token: '',
};

const ApiContext = createContext<ApiContextValue | null>(null);

export function ApiProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ApiSession>(defaultSession);

  const request = useCallback(
    <T,>(path: string, init: RequestInit = {}) =>
      apiFetch<T>(session.baseUrl, session.token, path, init),
    [session.baseUrl, session.token],
  );

  const value = useMemo<ApiContextValue>(
    () => ({
      session,
      sessionConfigured: Boolean(session.actorId.trim() && session.token.trim()),
      updateSession: setSession,
      disconnect: () =>
        setSession((current) => ({ ...current, actorId: '', token: '' })),
      request,
    }),
    [session, request],
  );

  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>;
}

export function useApi() {
  const context = useContext(ApiContext);
  if (!context) throw new Error('useApi must be used inside ApiProvider.');
  return context;
}
