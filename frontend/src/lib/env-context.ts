import React, { useContext, ReactNode, useEffect, useState } from 'react';

type Environment = 'development' | 'production';

export type ActorRole = 'customer' | 'restaurant' | 'rider' | 'admin';

type Actor = {
  id: string;
  role: ActorRole;
  token?: string;
};

const environment = 'development';
const apiBaseUrl = 'http://localhost:4000';
const actor: Actor | null = null;

export const useEnv = () => {
  // Simple environment hook - keeps actor and environment in memory only
  // Token is never written to URL, localStorage, or logs
  return { environment, apiBaseUrl, actor, setEnvironment: () => {}, setApiBaseUrl: () => {}, setActor: () => {}, connect: () => {}, disconnect: () => {} };
};

export function EnvProvider({ children }: { children: ReactNode }) {
  const [env, setEnv] = useState<Environment>('development');
  const [actor, setActor] = useState<Actor | null>(null);

  useEffect(() => {
    const checkEnv = () => {
      const url =
        typeof window !== 'undefined' ? window.location.origin : '';
      setEnv(
        url.includes('localhost') || url.includes('127.0.0.1')
          ? 'development'
          : 'production',
      );
    };
    checkEnv();
  }, []);

  const connect = (role: ActorRole, id: string, token: string) => {
    setActor({ id, role, token });
  };

  const disconnect = () => {
    setActor(null);
  };

  return children;
}