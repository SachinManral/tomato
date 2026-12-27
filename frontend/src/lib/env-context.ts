import React, {
  createContext,
  useContext,
  ReactNode,
  useEffect,
  useState,
} from 'react';

type Environment = 'development' | 'production';

type Actor = {
  id: string;
  role: ActorRole;
};

type ActorRole = 'customer' | 'restaurant' | 'rider' | 'admin';

interface EnvContextProps {
  environment: Environment;
  setEnvironment: (env: Environment) => void;
  apiBaseUrl: string;
  setApiBaseUrl: (url: string) => void;
  actor: Actor | null;
  setActor: (actor: Actor | null) => void;
  connect: (role: ActorRole, id: string, token: string) => void;
  disconnect: () => void;
}

const EnvContext = createContext<EnvContextProps | undefined>(undefined);

export const useEnv = (): EnvContextProps => {
  const ctx = useContext(EnvContext);
  if (!ctx) {
    throw new Error('useEnv must be used within an EnvProvider');
  }
  return ctx;
};

export const EnvProvider = ({
  children,
}: { children: ReactNode }) => {
  const [environment, setEnvironment] = useState<Environment>('development');
  const [apiBaseUrl, setApiBaseUrl] = useState<string>('http://localhost:4000');
  const [actor, setActor] = useState<Actor | null>(null);

  useEffect(() => {
    const checkEnv = () => {
      const url = typeof window !== 'undefined' ? window.location.origin : '';
      setEnvironment(
        url.includes('localhost') || url.includes('127.0.0.1')
          ? 'development'
          : 'production',
      );
    };
    checkEnv();
  }, []);

  const connect = (role: ActorRole, id: string, token: string) => {
    setActor({ id, role });
  };

  const disconnect = () => {
    setActor(null);
    // Token is kept only in memory for the active session
    // Never write to URL, localStorage, or logs
  };

  return (
    <EnvContext.Provider
      value={{
        environment,
        setEnvironment,
        apiBaseUrl,
        setApiBaseUrl,
        actor,
        setActor,
        connect,
        disconnect,
      }}
    >
      {children}
    </EnvContext.Provider>
  );
};