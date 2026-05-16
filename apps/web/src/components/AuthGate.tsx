/**
 * @file apps/web/src/components/AuthGate.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api.js";
import { Login } from "./Login.js";

type Status =
  | { kind: "checking" }
  | { kind: "authenticated"; email: string }
  | { kind: "anonymous" };

interface AuthCtx {
  email: string;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx | null>(null);

export function useAuth(): AuthCtx | null {
  return useContext(AuthContext);
}

interface Props {
  children: ReactNode;
}

export function AuthGate({ children }: Props) {
  const [status, setStatus] = useState<Status>({ kind: "checking" });

  const refresh = useCallback(() => {
    setStatus({ kind: "checking" });
    api.auth
      .me()
      .then((u) => setStatus({ kind: "authenticated", email: u.email }))
      .catch(() => setStatus({ kind: "anonymous" }));
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setStatus({ kind: "anonymous" });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (status.kind === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div
          aria-label="Loading"
          className="h-10 w-10 animate-spin rounded-full border-2 border-slate-700 border-t-slate-200"
        />
      </div>
    );
  }

  if (status.kind === "anonymous") {
    return <Login onLoggedIn={refresh} />;
  }

  return (
    <AuthContext.Provider value={{ email: status.email, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
