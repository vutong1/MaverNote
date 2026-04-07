'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { api } from '@/lib/api';
import type { User } from '@/types';

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<string>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx | null>(null);

/**
 * Schedule a silent token refresh 60 seconds before expiry.
 * @param tokenExpiresAt - Unix timestamp (seconds) when current token expires
 * @returns cleanup function that cancels the scheduled refresh
 */
function scheduleTokenRefresh(tokenExpiresAt: number, onRefresh: () => void): () => void {
  const msUntilExpiry = tokenExpiresAt * 1000 - Date.now();
  const delay = Math.max(0, msUntilExpiry - 60_000); // fire 60s before expiry
  if (delay > 7 * 24 * 60 * 60 * 1000) return () => {}; // sanity: skip if > 7 days out
  const t = setTimeout(onRefresh, delay);
  return () => clearTimeout(t);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const cancelRefreshTimer = useRef<() => void>(() => {});

  const silentRefresh = useCallback(async () => {
    try {
      // /auth/refresh sets a fresh httpOnly cookie and returns the new expiry
      const { user: u, tokenExpiresAt } = await api.auth.refresh();
      setUser(u);
      cancelRefreshTimer.current();
      cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
    } catch {
      // Silent refresh failed — don't log out; the next protected API call will
      // get a 401 and trigger the standard redirect in fetchJSON.
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    try {
      // /auth/me verifies the httpOnly cookie and returns user + token expiry
      const { user: u, tokenExpiresAt } = await api.auth.me();
      setUser(u);
      if (tokenExpiresAt) {
        cancelRefreshTimer.current();
        cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
      }
    } catch (err) {
      // Only clear user state on confirmed auth failures — not on network/timeout
      // errors, which would log the user out when the backend is temporarily down.
      const httpStatus = (err as Error & { httpStatus?: number }).httpStatus;
      if (httpStatus !== 401 && httpStatus !== 403 && httpStatus !== undefined) {
        // Non-auth error (e.g. 500, network): keep state, let retry handle it
        return;
      }
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [silentRefresh]);

  useEffect(() => {
    // Skip the session check on public auth pages — avoids a guaranteed
    // 401 console error when the user hasn't logged in yet.
    if (typeof window !== 'undefined' &&
        (window.location.pathname === '/login' || window.location.pathname === '/register')) {
      setLoading(false);
      return;
    }
    refresh();
    return () => { cancelRefreshTimer.current(); };
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    // /auth/login sets the httpOnly cookie; response carries user + token expiry
    const { user: u, tokenExpiresAt } = await api.auth.login(email, password);
    setUser(u);
    cancelRefreshTimer.current();
    cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
  }, [silentRefresh]);

  const register = useCallback(async (email: string, password: string, name?: string) => {
    const { message } = await api.auth.register(email, password, name);
    return message;
  }, []);

  const logout = useCallback(async () => {
    cancelRefreshTimer.current();
    try { await api.auth.logout(); } catch { /* best-effort */ }
    setUser(null);
    window.location.href = '/login';
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
