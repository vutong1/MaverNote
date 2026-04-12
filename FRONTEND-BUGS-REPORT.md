# Frontend Bugs & Edge Cases Report
**Generated:** 2026-04-13  
**Scope:** Deep audit of frontend codebase focusing on error handling, state management, and edge cases

---

## 🔴 CRITICAL BUGS

### 1. **Unprotected JSON.parse() - Potential Crash**
**Severity:** HIGH  
**Files:**
- `frontend/src/components/KanbanView.tsx:254`
- `frontend/src/components/ProjectTaskTable.tsx:1465`
- `frontend/src/components/TaskDetailModal.tsx:199`
- `frontend/src/app/life-calendar/page.tsx:128`
- `frontend/src/app/settings/page.tsx:854`

**Issue:**
```tsx
// KanbanView.tsx:254
const saved = localStorage.getItem('mavernote_kanban_columns');
return saved ? JSON.parse(saved) : DEFAULT_COLUMNS; // ❌ No try-catch
```

**Risk:** If localStorage contains corrupted/invalid JSON, the entire component will crash.

**Fix:**
```tsx
const saved = localStorage.getItem('mavernote_kanban_columns');
try {
  return saved ? JSON.parse(saved) : DEFAULT_COLUMNS;
} catch {
  localStorage.removeItem('mavernote_kanban_columns');
  return DEFAULT_COLUMNS;
}
```

---

### 2. **WebSocket Message Parsing Without Error Handling**
**Severity:** HIGH  
**File:** `frontend/src/lib/ws-context.tsx:135`

**Issue:**
```tsx
ws.onmessage = (ev) => {
  try {
    const msg = JSON.parse(ev.data as string) as WsServerMessage;
    // ... processing
  } catch {
    // ignore non-JSON messages ✅ Good
  }
};
```

**Partial Fix Exists:** The code has try-catch, but it silently ignores all errors.

**Risk:** Malformed messages are silently dropped without logging, making debugging difficult.

**Improved Fix:**
```tsx
ws.onmessage = (ev) => {
  try {
    const msg = JSON.parse(ev.data as string) as WsServerMessage;
    // ... processing
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('[WS] Failed to parse message:', ev.data, err);
    }
  }
};
```

---

### 3. **Race Condition in Auth Token Refresh**
**Severity:** HIGH  
**File:** `frontend/src/lib/auth-context.tsx:40-55`

**Issue:**
```tsx
const silentRefresh = useCallback(async () => {
  try {
    const { user: u, tokenExpiresAt } = await api.auth.refresh();
    setUser(u);
    cancelRefreshTimer.current();
    cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
    // ... dispatch event
  } catch {
    // Silent refresh failed — don't log out
  }
}, []); // ❌ Empty deps array
```

**Risk:** 
1. If multiple refresh calls happen simultaneously (e.g., from multiple tabs), they can race
2. The empty dependency array means `silentRefresh` captures stale closure values

**Fix:**
```tsx
const refreshInProgress = useRef(false);

const silentRefresh = useCallback(async () => {
  if (refreshInProgress.current) return;
  refreshInProgress.current = true;
  
  try {
    const { user: u, tokenExpiresAt } = await api.auth.refresh();
    setUser(u);
    cancelRefreshTimer.current();
    cancelRefreshTimer.current = scheduleTokenRefresh(tokenExpiresAt, silentRefresh);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('mavernote:auth-refreshed'));
    }
  } catch (err) {
    const httpStatus = (err as Error & { httpStatus?: number }).httpStatus;
    if (httpStatus === 401 || httpStatus === 403) {
      setUser(null);
      window.location.href = '/login';
    }
  } finally {
    refreshInProgress.current = false;
  }
}, []);
```

---

### 4. **WebSocket Reconnection Without Exponential Backoff Limit**
**Severity:** MEDIUM  
**File:** `frontend/src/lib/ws-context.tsx:163-166`

**Issue:**
```tsx
ws.onclose = () => {
  // ...
  reconnectTimer.current = setTimeout(() => {
    reconnectDelay.current = Math.min(reconnectDelay.current * 2, 30000);
    connect();
  }, reconnectDelay.current);
};
```

**Risk:** If the server is down for extended periods, the client will keep reconnecting every 30 seconds indefinitely, wasting resources.

**Fix:**
```tsx
const maxReconnectAttempts = 10;
const reconnectAttempts = useRef(0);

ws.onclose = () => {
  connectingRef.current = false;
  setStatus('disconnected');
  wsRef.current = null;
  
  if (intentionalClose.current) {
    intentionalClose.current = false;
    reconnectAttempts.current = 0;
    return;
  }
  
  if (reconnectAttempts.current >= maxReconnectAttempts) {
    console.error('[WS] Max reconnection attempts reached');
    return;
  }
  
  reconnectAttempts.current++;
  reconnectTimer.current = setTimeout(() => {
    reconnectDelay.current = Math.min(reconnectDelay.current * 2, 30000);
    connect();
  }, reconnectDelay.current);
};

// Reset on successful connection
ws.onopen = () => {
  connectingRef.current = false;
  setStatus('connected');
  reconnectDelay.current = 1000;
  reconnectAttempts.current = 0; // ✅ Reset counter
};
```

---

## 🟠 HIGH PRIORITY BUGS

### 5. **Missing Null Checks on Array Operations**
**Severity:** MEDIUM  
**Files:** Multiple (see grep results)

**Issue:**
```tsx
// app/page.tsx:59
const selected = restored ?? list[0] ?? null; // ✅ Good
// But elsewhere:
const task = tasks.find((t) => t.id === id); // ❌ No null check before use
```

**Risk:** `.find()` returns `undefined` if not found, which can cause crashes when accessing properties.

**Fix Pattern:**
```tsx
const task = tasks.find((t) => t.id === id);
if (!task) {
  console.warn(`Task ${id} not found`);
  return;
}
// Safe to use task here
```

---

### 6. **localStorage Access Without SSR Guard**
**Severity:** MEDIUM  
**Files:** Multiple

**Issue:**
```tsx
// Some places have guards:
if (typeof window !== 'undefined') {
  localStorage.setItem(...);
}

// But many don't:
localStorage.getItem('mavernote_kanban_columns'); // ❌ Crashes in SSR
```

**Risk:** Next.js SSR will crash when accessing `localStorage` during server-side rendering.

**Fix:** Wrap ALL localStorage access:
```tsx
const getLocalStorage = (key: string, fallback: string = '') => {
  if (typeof window === 'undefined') return fallback;
  return localStorage.getItem(key) ?? fallback;
};

const setLocalStorage = (key: string, value: string) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn(`Failed to save to localStorage: ${key}`, err);
  }
};
```

---

### 7. **Unhandled Promise Rejections in Event Handlers**
**Severity:** MEDIUM  
**Files:** Multiple components

**Issue:**
```tsx
// TaskDetailModal.tsx:247
const handleSendComment = useCallback(async () => {
  if (!commentDraft.trim()) return;
  setCommentSending(true);
  try {
    const c = await api.comments.create(task.id, { content: commentDraft.trim() });
    setComments(prev => [...prev, c]);
    setCommentDraft('');
  } catch { /* ignore */ } // ❌ Silent failure
  setCommentSending(false);
}, [commentDraft, task.id]);
```

**Risk:** Users don't know if their action failed. Silent failures lead to confusion.

**Fix:**
```tsx
const [error, setError] = useState<string | null>(null);

const handleSendComment = useCallback(async () => {
  if (!commentDraft.trim()) return;
  setCommentSending(true);
  setError(null);
  try {
    const c = await api.comments.create(task.id, { content: commentDraft.trim() });
    setComments(prev => [...prev, c]);
    setCommentDraft('');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to post comment';
    setError(msg);
  } finally {
    setCommentSending(false);
  }
}, [commentDraft, task.id]);

// In JSX:
{error && <div className="text-red-500 text-xs">{error}</div>}
```

---

### 8. **Memory Leak: Missing Cleanup for setTimeout/setInterval**
**Severity:** MEDIUM  
**Files:** Multiple

**Issue:**
```tsx
// DocumentView.tsx:220
const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

// Later:
saveTimer.current = setTimeout(async () => {
  // save logic
}, 1000);

// ❌ No cleanup in useEffect return
```

**Risk:** If component unmounts before timer fires, the timer keeps running and tries to update unmounted component state.

**Fix:**
```tsx
useEffect(() => {
  return () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  };
}, []);
```

---

### 9. **Potential Infinite Loop in useEffect**
**Severity:** MEDIUM  
**File:** `frontend/src/lib/workspace-context.tsx:76-88`

**Issue:**
```tsx
useEffect(() => {
  if (!user) {
    setWorkspaces([]);
    setCurrentWorkspace(null);
    setLoading(false);
    fetchedRef.current = false;
    return;
  }
  if (fetchedRef.current) return;
  fetchedRef.current = true;
  setLoading(true);
  fetchWorkspaces(); // ❌ If this fails and retries, could loop
}, [user, fetchWorkspaces]);
```

**Risk:** If `fetchWorkspaces` throws an error and doesn't set `fetchedRef.current = true`, the effect could retry indefinitely.

**Fix:** The current code is mostly safe because `fetchedRef.current = true` is set BEFORE the async call. But add error boundary:
```tsx
useEffect(() => {
  if (!user) {
    setWorkspaces([]);
    setCurrentWorkspace(null);
    setLoading(false);
    fetchedRef.current = false;
    return;
  }
  if (fetchedRef.current) return;
  fetchedRef.current = true;
  setLoading(true);
  
  fetchWorkspaces().catch((err) => {
    console.error('[workspace] Failed to fetch workspaces:', err);
    setLoading(false);
  });
}, [user, fetchWorkspaces]);
```

---

## 🟡 MEDIUM PRIORITY ISSUES

### 10. **Missing Input Validation on Client Side**
**Severity:** MEDIUM  
**Files:** All form components

**Issue:** Most forms submit directly to API without client-side validation.

**Example:**
```tsx
// TaskDetailModal.tsx:240
const handleSaveDescription = () => {
  setIsEditingDesc(false);
  if (description !== (task.description || '')) {
    onUpdateTask(task.id, { description }); // ❌ No validation
  }
};
```

**Risk:** 
- Empty strings when user expects non-empty
- Excessively long inputs causing backend errors
- Special characters that might break rendering

**Fix:**
```tsx
const handleSaveDescription = () => {
  setIsEditingDesc(false);
  const trimmed = description.trim();
  
  if (trimmed.length > 10000) {
    alert('Description too long (max 10,000 characters)');
    return;
  }
  
  if (trimmed !== (task.description || '')) {
    onUpdateTask(task.id, { description: trimmed });
  }
};
```

---

### 11. **Race Condition in Workspace Refresh**
**Severity:** MEDIUM  
**File:** `frontend/src/lib/workspace-context.tsx:99-109`

**Issue:**
```tsx
const refreshingRef = useRef(false);

const refreshWorkspaces = useCallback(async () => {
  if (refreshingRef.current) return; // ✅ Good guard
  refreshingRef.current = true;
  fetchedRef.current = false;
  try {
    await fetchWorkspaces();
  } finally {
    fetchedRef.current = true;
    refreshingRef.current = false;
  }
}, [fetchWorkspaces]);
```

**Risk:** If `fetchWorkspaces` throws, `fetchedRef.current` is still set to `true`, which might prevent future fetches.

**Fix:**
```tsx
const refreshWorkspaces = useCallback(async () => {
  if (refreshingRef.current) return;
  refreshingRef.current = true;
  fetchedRef.current = false;
  try {
    await fetchWorkspaces();
    fetchedRef.current = true;
  } catch (err) {
    console.error('[workspace] Refresh failed:', err);
    // Don't set fetchedRef.current = true on error
  } finally {
    refreshingRef.current = false;
  }
}, [fetchWorkspaces]);
```

---

### 12. **API Error Handling Redirects on Non-Auth Errors**
**Severity:** MEDIUM  
**File:** `frontend/src/lib/api.ts:23-26`

**Issue:**
```tsx
// Auto-redirect on 401 (expired/invalid cookie) — except for auth calls
if (res.status === 401 && typeof window !== 'undefined' && !url.startsWith('/auth/')) {
  window.location.href = '/login';
}
```

**Risk:** 
1. Hard redirect loses all application state
2. No way to recover from temporary auth issues
3. User loses unsaved work

**Fix:**
```tsx
if (res.status === 401 && typeof window !== 'undefined' && !url.startsWith('/auth/')) {
  // Dispatch event so app can handle gracefully
  window.dispatchEvent(new CustomEvent('mavernote:auth-expired', { 
    detail: { url, status: res.status } 
  }));
  
  // Give app 2 seconds to handle before hard redirect
  setTimeout(() => {
    if (window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
  }, 2000);
}
```

---

### 13. **Missing Error Boundaries**
**Severity:** MEDIUM  
**Files:** All pages

**Issue:** No React Error Boundaries to catch component crashes.

**Risk:** A single component error crashes the entire app.

**Fix:** Create error boundary:
```tsx
// components/ErrorBoundary.tsx
'use client';

import { Component, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="p-8 text-center">
          <h2 className="text-xl font-bold mb-4">Something went wrong</h2>
          <button onClick={() => window.location.reload()}>Reload Page</button>
        </div>
      );
    }

    return this.props.children;
  }
}
```

---

### 14. **Drag & Drop Without Accessibility**
**Severity:** LOW  
**Files:** `KanbanView.tsx`, `ProjectTaskTable.tsx`

**Issue:** Drag-and-drop is mouse-only, no keyboard support.

**Risk:** Users with disabilities or keyboard-only users cannot reorder tasks.

**Fix:** Add keyboard handlers:
```tsx
onKeyDown={(e) => {
  if (e.key === 'ArrowUp' && e.altKey) {
    // Move task up
  }
  if (e.key === 'ArrowDown' && e.altKey) {
    // Move task down
  }
}}
tabIndex={0}
role="button"
aria-label="Drag to reorder"
```

---

## 🟢 LOW PRIORITY / EDGE CASES

### 15. **SSE Reconnection Without User Feedback**
**Severity:** LOW  
**File:** `frontend/src/components/NotificationBridge.tsx`

**Issue:** When SSE disconnects and reconnects, user has no visual feedback.

**Fix:** Add toast notification or status indicator.

---

### 16. **No Handling for Browser Back Button**
**Severity:** LOW

**Issue:** Some modals/panels don't integrate with browser history.

**Fix:** Use `window.history.pushState()` for modal states.

---

### 17. **Missing Debounce on Search Inputs**
**Severity:** LOW  
**Files:** Multiple search inputs

**Issue:** Search triggers on every keystroke, causing unnecessary API calls.

**Fix:**
```tsx
import { useMemo } from 'react';
import debounce from 'lodash/debounce';

const debouncedSearch = useMemo(
  () => debounce((query: string) => {
    // Perform search
  }, 300),
  []
);
```

---

### 18. **Potential XSS in Markdown Rendering**
**Severity:** LOW (if using trusted input only)  
**File:** `frontend/src/components/QuickCaptureBar.tsx:47-68`

**Issue:**
```tsx
<ReactMarkdown
  remarkPlugins={[remarkGfm]}
  components={{
    a: ({ href, children }) => {
      const safe = href && (href.startsWith('http://') || href.startsWith('https://')) ? href : undefined;
      if (!safe) return <span>{children}</span>;
      return <a href={safe} target="_blank" rel="noreferrer noopener">{children}</a>;
    },
  }}
>
  {content}
</ReactMarkdown>
```

**Risk:** If AI-generated content contains malicious markdown, it could inject scripts.

**Fix:** Use `rehype-sanitize` plugin:
```tsx
import rehypeSanitize from 'rehype-sanitize';

<ReactMarkdown
  remarkPlugins={[remarkGfm]}
  rehypePlugins={[rehypeSanitize]}
  // ...
>
```

---

## 📊 SUMMARY

| Severity | Count | Examples |
|----------|-------|----------|
| 🔴 CRITICAL | 4 | JSON.parse crashes, WS race conditions, auth refresh bugs |
| 🟠 HIGH | 5 | Missing null checks, localStorage SSR issues, memory leaks |
| 🟡 MEDIUM | 5 | Input validation, error boundaries, API error handling |
| 🟢 LOW | 4 | Accessibility, debouncing, user feedback |
| **TOTAL** | **18** | |

---

## 🔧 RECOMMENDED FIXES (Priority Order)

### Phase 1: Critical (Do First)
1. ✅ Wrap all `JSON.parse()` in try-catch
2. ✅ Add race condition guards to auth refresh
3. ✅ Fix WebSocket reconnection limits
4. ✅ Add null checks before array operations

### Phase 2: High Priority
5. ✅ Create localStorage utility with SSR guards
6. ✅ Add error states to all async operations
7. ✅ Clean up timers in useEffect returns
8. ✅ Add error boundaries to pages

### Phase 3: Medium Priority
9. ✅ Add client-side input validation
10. ✅ Improve API error handling (avoid hard redirects)
11. ✅ Add loading/error states to all data fetches

### Phase 4: Low Priority
12. ✅ Add keyboard accessibility to drag-and-drop
13. ✅ Debounce search inputs
14. ✅ Add user feedback for connection states

---

## 🛠️ UTILITY FUNCTIONS TO CREATE

### 1. Safe localStorage wrapper
```tsx
// lib/storage.ts
export const storage = {
  get: (key: string, fallback: string = ''): string => {
    if (typeof window === 'undefined') return fallback;
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },
  
  set: (key: string, value: string): boolean => {
    if (typeof window === 'undefined') return false;
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (err) {
      console.warn(`Failed to save to localStorage: ${key}`, err);
      return false;
    }
  },
  
  getJSON: <T>(key: string, fallback: T): T => {
    const raw = storage.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      storage.remove(key);
      return fallback;
    }
  },
  
  setJSON: <T>(key: string, value: T): boolean => {
    try {
      return storage.set(key, JSON.stringify(value));
    } catch {
      return false;
    }
  },
  
  remove: (key: string): void => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  },
};
```

### 2. Safe async wrapper
```tsx
// lib/safe-async.ts
export async function safeAsync<T>(
  fn: () => Promise<T>,
  fallback: T,
  onError?: (err: unknown) => void
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    onError?.(err);
    return fallback;
  }
}

// Usage:
const tasks = await safeAsync(
  () => api.tasks.list(workspaceId),
  [],
  (err) => console.error('Failed to load tasks:', err)
);
```

---

## 📝 TESTING CHECKLIST

- [ ] Test with corrupted localStorage data
- [ ] Test with network offline/online transitions
- [ ] Test with expired auth tokens
- [ ] Test with WebSocket disconnections
- [ ] Test with empty arrays/null values
- [ ] Test with SSR (disable JavaScript and check)
- [ ] Test with slow network (throttle to 3G)
- [ ] Test keyboard-only navigation
- [ ] Test with screen reader
- [ ] Test concurrent operations (open multiple tabs)

---

**End of Report**
