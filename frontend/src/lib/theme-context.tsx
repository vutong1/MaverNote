'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';

/** Stored user preference (Settings UI). */
export type ThemePreference = 'light' | 'dark' | 'system';

/** Effective light/dark applied to `document.documentElement[data-theme]`. */
export type ResolvedTheme = 'light' | 'dark';

interface ThemeCtx {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
  /** Flips the **visible** theme by setting an explicit light/dark preference (leaves system mode). */
  toggle: () => void;
}

function getSystemIsDark(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolvePreference(pref: ThemePreference, systemIsDark: boolean): ResolvedTheme {
  if (pref === 'system') return systemIsDark ? 'dark' : 'light';
  return pref;
}

const STORAGE_KEY = 'mavernote-theme';

const defaultCtx: ThemeCtx = {
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: () => {},
  toggle: () => {},
};

const ThemeContext = createContext<ThemeCtx>(defaultCtx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>('light');
  const [systemIsDark, setSystemIsDark] = useState(false);

  const resolvedTheme = useMemo(
    () => resolvePreference(theme, systemIsDark),
    [theme, systemIsDark],
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    let pref: ThemePreference = 'light';
    if (stored === 'dark' || stored === 'light' || stored === 'system') {
      pref = stored;
    }
    const sys = getSystemIsDark();
    
    // Set theme and system state on mount asynchronously to prevent warning
    const t = setTimeout(() => {
      setThemeState(pref);
      setSystemIsDark(sys);
    }, 0);
    
    document.documentElement.setAttribute('data-theme', resolvePreference(pref, sys));
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemIsDark(mq.matches);
    mq.addEventListener('change', onChange);
    
    const t = setTimeout(() => {
      setSystemIsDark(mq.matches);
    }, 0);
    
    return () => {
      mq.removeEventListener('change', onChange);
      clearTimeout(t);
    };
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.setAttribute(
      'data-theme',
      resolvePreference(next, getSystemIsDark()),
    );
  }, []);

  const toggle = useCallback(() => {
    setThemeState((prevPref) => {
      const currentResolved = resolvePreference(prevPref, getSystemIsDark());
      const nextPref: ThemePreference = currentResolved === 'light' ? 'dark' : 'light';
      localStorage.setItem(STORAGE_KEY, nextPref);
      document.documentElement.setAttribute('data-theme', nextPref);
      return nextPref;
    });
  }, []);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme, toggle }),
    [theme, resolvedTheme, setTheme, toggle],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
