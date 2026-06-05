'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { api } from '@/lib/api';
import type { User } from '@/types';

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  completeTotpLogin: (temp_token: string, code: string) => Promise<void>;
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
  if (delay > 7 * 24 * 60 * 60 * 1000) {
    console.warn('[auth] Token expiry too far in the future, skipping scheduled refresh');
    return () => {};
  }
  const t = setTimeout(onRefresh, delay);
  return () => clearTimeout(t);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const cancelRefreshTimer = useRef<() => void>(() => {});
  const refreshPromiseRef = useRef<Promise<void> | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const silentRefresh = useCallback(async () => {
    // Prevent concurrent refresh calls
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    
    refreshPromiseRef.current = (async () => {
      try {
        // /auth/refresh sets a fresh httpOnly cookie and returns the new expiry
        const { user: u, tokenExpiresAt } = await api.auth.refresh();
        setUser(u);
        if (typeof window !== 'undefined') {
          localStorage.setItem('mavernote:logged_in', 'true');
        }
        cancelRefreshTimer.current();
        cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
        // Notify WS/SSE to reconnect with the fresh cookie
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('mavernote:auth-refreshed'));
        }
      } catch {
        // Silent refresh failed — don't log out; the next protected API call will
        // get a 401 and trigger the standard redirect in fetchJSON.
      } finally {
        refreshPromiseRef.current = null;
      }
    })();
    
    return refreshPromiseRef.current;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    // Prevent concurrent refresh calls
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    
    refreshPromiseRef.current = (async () => {
      try {
        // /auth/me verifies the httpOnly cookie and returns user + token expiry
        const { user: u, tokenExpiresAt } = await api.auth.me();
        setUser(u);
        if (typeof window !== 'undefined') {
          localStorage.setItem('mavernote:logged_in', 'true');
        }
        if (tokenExpiresAt) {
          cancelRefreshTimer.current();
          cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
        }
      } catch (err) {
        const httpStatus = (err as Error & { httpStatus?: number }).httpStatus;
        if (httpStatus === 401 || httpStatus === 403) {
          setUser(null);
          if (typeof window !== 'undefined') {
            localStorage.removeItem('mavernote:logged_in');
          }
          return;
        }
        // Network errors, 500, 502, 503, etc: keep user state, don't log out.
        // The backend may be temporarily down — don't punish the user.
        if (userRef.current) return;
      } finally {
        setLoading(false);
        refreshPromiseRef.current = null;
      }
    })();
    
    return refreshPromiseRef.current;
  }, [silentRefresh]);

  useEffect(() => {
    // Skip the session check on public auth pages — avoids a guaranteed
    // 401 console error when the user hasn't logged in yet.
    if (typeof window !== 'undefined' &&
        (window.location.pathname === '/login' || window.location.pathname === '/register')) {
      setLoading(false);
      return;
    }
    // Skip checking session for guest users to prevent redundant 401 console errors
    const wasLoggedIn = typeof window !== 'undefined' && localStorage.getItem('mavernote:logged_in') === 'true';
    if (!wasLoggedIn) {
      setLoading(false);
      return;
    }
    refresh();
    return () => { cancelRefreshTimer.current(); };
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    // /auth/login sets the httpOnly cookie; response carries user + token expiry
    const result = await api.auth.login(email, password);
    if (result.requiresTOTP) {
      // Throw a typed error so the login page can show the TOTP prompt
      const err = new Error('2FA_REQUIRED') as Error & { temp_token: string };
      err.temp_token = result.temp_token;
      throw err;
    }
    setUser(result.user);
    if (typeof window !== 'undefined') {
      localStorage.setItem('mavernote:logged_in', 'true');
    }
    cancelRefreshTimer.current();
    cancelRefreshTimer.current = scheduleTokenRefresh(result.tokenExpiresAt, silentRefresh);
  }, [silentRefresh]);

  const completeTotpLogin = useCallback(async (temp_token: string, code: string) => {
    const { user: u, tokenExpiresAt } = await api.auth.totp.verify(temp_token, code);
    setUser(u);
    if (typeof window !== 'undefined') {
      localStorage.setItem('mavernote:logged_in', 'true');
    }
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
    if (typeof window !== 'undefined') {
      localStorage.removeItem('mavernote:logged_in');
    }
    window.location.href = '/login';
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, completeTotpLogin, register, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
