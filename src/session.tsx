import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

const STORAGE_KEY = "domain-inbox.session";

type SessionValue = {
  token: string | null;
  accept: (token: string) => void;
  clear: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));
  const value = useMemo<SessionValue>(
    () => ({
      token,
      accept(next) {
        localStorage.setItem(STORAGE_KEY, next);
        setToken(next);
      },
      clear() {
        localStorage.removeItem(STORAGE_KEY);
        setToken(null);
      },
    }),
    [token],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("Session is unavailable");
  return value;
}
