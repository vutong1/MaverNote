/**
 * Safe localStorage utilities that prevent crashes from corrupted data
 */

/**
 * Safely parse JSON from localStorage with fallback
 * @param key - localStorage key
 * @param fallback - default value if key doesn't exist or JSON is invalid
 * @returns parsed value or fallback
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
 * Safely set item in localStorage with JSON stringification
 * @param key - localStorage key
 * @param value - value to store
 */
export function safeSetItem(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`[storage] Failed to set ${key}:`, err);
  }
}

/**
 * Safely get string from localStorage (no JSON parsing)
 * @param key - localStorage key
 * @param fallback - default value if key doesn't exist
 * @returns string value or fallback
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
 * @param key - localStorage key
 */
export function safeRemoveItem(key: string): void {
  if (typeof window === 'undefined') return;
  
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.error(`[storage] Failed to remove ${key}:`, err);
  }
}
