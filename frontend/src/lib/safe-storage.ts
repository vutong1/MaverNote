/**
 * Safe localStorage utilities that prevent crashes from corrupted data.
 * Includes quota-aware eviction: when QuotaExceededError is thrown, the oldest
 * CEO chat histories and column caches (largest consumers) are evicted and the
 * write is retried once.
 */

// Prefixes of keys that can be sacrificed when quota is full (ordered by eviction priority)
const EVICTABLE_PREFIXES = ['ceo-chat:', 'col-layout:', 'col-widths:', 'kanban-cols:'];

function collectEvictableKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && EVICTABLE_PREFIXES.some((p) => k.startsWith(p))) keys.push(k);
    }
  } catch { /* ignore */ }
  return keys;
}

/** Evict up to `count` stale keys to free space. Returns the number removed. */
function evictOldEntries(count = 10): number {
  const keys = collectEvictableKeys();
  const toRemove = keys.slice(0, count);
  for (const k of toRemove) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
  return toRemove.length;
}

/**
 * Safely parse JSON from localStorage with fallback
 */
export function safeGetItem<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const item = localStorage.getItem(key);
    if (item === null) return fallback;
    return JSON.parse(item) as T;
  } catch (err) {
    console.warn(`[storage] Failed to parse ${key}, using fallback:`, err);
    return fallback;
  }
}

/**
 * Safely set item in localStorage with JSON stringification.
 * On QuotaExceededError, evicts old chat/layout data and retries once.
 */
export function safeSetItem(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  const serialized = (() => { try { return JSON.stringify(value); } catch { return null; } })();
  if (serialized === null) return;
  try {
    localStorage.setItem(key, serialized);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      const freed = evictOldEntries(10);
      if (freed > 0) {
        try { localStorage.setItem(key, serialized); return; } catch { /* give up */ }
      }
      console.warn(`[storage] Quota full — could not save ${key}`);
    } else {
      console.error(`[storage] Failed to set ${key}:`, err);
    }
  }
}

/**
 * Safely get string from localStorage (no JSON parsing)
 */
export function safeGetString(key: string, fallback: string = ''): string {
  if (typeof window === 'undefined') return fallback;
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch (err) {
    console.warn(`[storage] Failed to get ${key}:`, err);
    return fallback;
  }
}

/**
 * Safely remove item from localStorage
 */
export function safeRemoveItem(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.error(`[storage] Failed to remove ${key}:`, err);
  }
}

/** Remove all keys with the given prefix (e.g. to clear all ceo-chat entries). */
export function evictByPrefix(prefix: string): void {
  if (typeof window === 'undefined') return;
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
  } catch { /* ignore */ }
  for (const k of keys) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
}
