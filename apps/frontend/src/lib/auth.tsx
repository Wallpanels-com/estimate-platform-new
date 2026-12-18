import { isEmbedded, tokenStorage } from "./portal";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, clearRevisions, request, TOKEN_KEY } from "./api";
import type { User } from "./types";
const Context = createContext<{
  token: string | null;
  user?: User;
  loading: boolean;
  signIn: (token: string) => void;
  signOut: () => void;
}>({ token: null, loading: false, signIn: () => {}, signOut: () => {} });
export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => tokenStorage.getItem(TOKEN_KEY));
  const client = useQueryClient();
  const me = useQuery({
    queryKey: ["me", token],
    queryFn: () => request<User>("/auth/me"),
    enabled: !!token,
    // A short gateway outage during deploy must not look like a revoked session.
    retry: (attempt, error) =>
      attempt < 2 &&
      error instanceof ApiError &&
      [502, 503, 504].includes(error.status),
    retryDelay: (attempt) => 1000 * (attempt + 1) + Math.random() * 500,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
  function signOut() {
    delete document.body.dataset.workspacePreview;
    tokenStorage.removeItem(TOKEN_KEY);
    setToken(null);
    clearRevisions();
    client.clear();
  }
  useEffect(() => {
    if (isEmbedded) return;
    const syncSession = () => {
      const next = tokenStorage.getItem(TOKEN_KEY);
      if (next === token) return;
      // Another tab changed accounts. Discard data scoped to the old session.
      clearRevisions();
      client.clear();
      setToken(next);
    };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === TOKEN_KEY || event.key === null) syncSession();
    };
    window.addEventListener("storage", storageChanged);
    window.addEventListener("pageshow", syncSession);
    return () => {
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("pageshow", syncSession);
    };
  }, [client, token]);
  useEffect(() => {
    if (token && me.data?.is_active && me.data.workspace_preview_enabled)
      document.body.dataset.workspacePreview = "true";
    else delete document.body.dataset.workspacePreview;
    return () => {
      delete document.body.dataset.workspacePreview;
    };
  }, [token, me.data?.is_active, me.data?.workspace_preview_enabled]);
  useEffect(() => {
    const expire = () => signOut();
    const accessChanged = () => {
      void client.invalidateQueries({ queryKey: ["me"] });
    };
    window.addEventListener("wallpanels:access-changed", accessChanged);
    window.addEventListener("wallpanels:unauthorized", expire);
    return () => {
      window.removeEventListener("wallpanels:unauthorized", expire);
      window.removeEventListener("wallpanels:access-changed", accessChanged);
    };
  }, [client]);
  return (
    <Context.Provider
      value={{
        token,
        user: me.data,
        loading: !!token && me.isLoading,
        signIn: (value) => {
          if (value !== token) {
            clearRevisions();
            client.clear();
          }
          tokenStorage.setItem(TOKEN_KEY, value);
          setToken(value);
        },
        signOut,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useAuth = () => useContext(Context);
