# Critical Fixes TODO - Priority 0
**Status**: Ready to implement  
**Estimated Time**: 3 hours  
**Impact**: Prevents crashes and security vulnerabilities

---

## 1. Fix Unprotected JSON.parse() Crashes ⚠️

**Files affected**: 10+ files using localStorage  
**Risk**: App crashes if localStorage corrupted  
**Time**: 30 minutes

### Pattern to find:
```bash
# Find all localStorage.getItem without try-catch
rg "localStorage\.getItem" --type ts --type tsx -A 2 -B 2
```

### Fix template:
```typescript
// BEFORE (crashes if invalid JSON)
const data = JSON.parse(localStorage.getItem('key') || '{}');

// AFTER (safe)
function safeJsonParse<T>(str: string | null, fallback: T): T {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

const data = safeJsonParse(localStorage.getItem('key'), {});
```

### Files to fix:
1. `frontend/src/app/page.tsx` - view mode, list mode
2. `frontend/src/app/settings/page.tsx` - settings data
3. `frontend/src/lib/theme-context.tsx` - theme preference
4. `frontend/src/lib/workspace-context.tsx` - last workspace
5. `frontend/src/components/ProjectTaskTable.tsx` - column config
6. `frontend/src/components/KanbanView.tsx` - column config
7. `frontend/src/lib/column-layouts.ts` - layout config
8. `frontend/src/components/TaskDetailModal.tsx` - modal state
9. `frontend/src/components/Header.tsx` - UI state
10. `frontend/src/components/NotificationBridge.tsx` - notification state

---

## 2. Fix Auth Refresh Race Condition 🔒

**File**: `frontend/src/lib/auth-context.tsx`  
**Risk**: Infinite loops, multiple refresh calls  
**Time**: 45 minutes

### Current issue:
```typescript
const refresh = useCallback(async () => {
  // Multiple calls can happen simultaneously
  const newUser = await api.auth.profile();
  setUser(newUser);
}, []);
```

### Fix:
```typescript
const refreshingRef = useRef(false);
const refreshPromiseRef = useRef<Promise<void> | null>(null);

const refresh = useCallback(async () => {
  // If already refreshing, return existing promise
  if (refreshPromiseRef.current) {
    return refreshPromiseRef.current;
  }
  
  refreshPromiseRef.current = (async () => {
    try {
      const newUser = await api.auth.profile();
      setUser(newUser);
    } finally {
      refreshPromiseRef.current = null;
    }
  })();
  
  return refreshPromiseRef.current;
}, []);
```

---

## 3. Fix WebSocket Infinite Reconnection 🌐

**File**: `frontend/src/lib/ws-context.tsx`  
**Risk**: DoS server with unlimited reconnects  
**Time**: 30 minutes

### Current issue:
```typescript
const connect = useCallback(() => {
  // No limit on reconnection attempts
  if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
  reconnectTimer.current = setTimeout(() => connect(), backoff);
}, []);
```

### Fix:
```typescript
const MAX_RECONNECT_ATTEMPTS = 10;
const reconnectAttemptsRef = useRef(0);

const connect = useCallback(() => {
  if (reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS) {
    console.error('[ws] Max reconnection attempts reached');
    setStatus('failed');
    return;
  }
  
  reconnectAttemptsRef.current++;
  
  // ... existing connection logic
  
  ws.onopen = () => {
    reconnectAttemptsRef.current = 0; // Reset on successful connection
    setStatus('connected');
  };
}, []);
```

---

## 4. Add Null Checks After .find() ✅

**Files affected**: 20+ locations  
**Risk**: TypeError: Cannot read property of undefined  
**Time**: 30 minutes

### Pattern to find:
```bash
# Find all .find() followed by property access
rg "\.find\([^)]+\)\." --type ts --type tsx
```

### Fix template:
```typescript
// BEFORE (crashes if not found)
const item = items.find(i => i.id === id);
console.log(item.name); // TypeError if undefined

// AFTER (safe)
const item = items.find(i => i.id === id);
if (!item) {
  console.error('Item not found');
  return;
}
console.log(item.name);

// OR use optional chaining
console.log(item?.name);
```

### Common locations:
- Task updates: `tasks.find(t => t.id === id)`
- Category lookups: `categories.find(c => c.id === id)`
- User lookups: `users.find(u => u.id === id)`
- Workspace selection: `workspaces.find(w => w.id === id)`

---

## 5. Fix SSRF DNS Rebinding Bypass 🛡️

**File**: `backend/notification-scheduler.js`  
**Risk**: Bypass private IP check via DNS rebinding  
**Time**: 45 minutes

### Current issue:
```javascript
const parsed = new URL(url.trim());
const host = parsed.hostname.toLowerCase();
if (host === 'localhost' || /^(10\.|172\.)/.test(host)) {
  return; // Only checks hostname, not resolved IP
}
```

### Fix:
```javascript
const dns = require('dns').promises;

async function isPrivateIP(ip) {
  return /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.|169\.254\.)/.test(ip) ||
         /^(::1|::ffff:127\.|fe80:|fc00:|fd00:)/.test(ip);
}

async function postWebhook(url, secret, body) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return;
  
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    
    // Check hostname blacklist
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      console.warn('[notifications] Webhook blocked: private hostname', host);
      return;
    }
    
    // Resolve DNS and check all IPs
    let addresses = [];
    try {
      addresses = await dns.resolve4(host);
    } catch {
      // Try IPv6 if IPv4 fails
      try {
        addresses = await dns.resolve6(host);
      } catch {
        console.warn('[notifications] Webhook blocked: DNS resolution failed', host);
        return;
      }
    }
    
    // Check if any resolved IP is private
    for (const ip of addresses) {
      if (await isPrivateIP(ip)) {
        console.warn('[notifications] Webhook blocked: resolves to private IP', ip);
        return;
      }
    }
    
    // Proceed with webhook
    const raw = JSON.stringify(body);
    const headers = { 'Content-Type': 'application/json', 'User-Agent': 'MaverNote-Webhook/1.0' };
    if (secret) headers['X-Maver-Signature'] = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
    
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 12000);
    try { 
      const res = await fetch(url.trim(), { method: 'POST', headers, body: raw, signal: ac.signal }); 
      await res.text(); // Consume response to release connection
    } catch (e) { 
      console.error('[notifications] Webhook POST failed:', e.message || e); 
    } finally { 
      clearTimeout(t); 
    }
  } catch (err) {
    console.error('[notifications] Webhook error:', err);
  }
}
```

---

## Quick Wins (Bonus - 15 min each)

### 6. Add SSR Guards for localStorage
```typescript
// Add to all localStorage access
if (typeof window === 'undefined') return defaultValue;
const value = localStorage.getItem('key');
```

### 7. Fix Missing Await in Webhook
```javascript
// backend/notification-scheduler.js line 248
// BEFORE
void postWebhook(url, secret, payload);

// AFTER
postWebhook(url, secret, payload).catch(err => 
  console.error('[webhook] Error:', err)
);
```

### 8. Add Max Size to Rate Limiter
```javascript
// backend/auth.js
const MAX_RATE_LIMIT_ENTRIES = 10000;

function checkLoginRateLimit(ip) {
  if (loginAttempts.size > MAX_RATE_LIMIT_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of loginAttempts) {
      if (now > v.resetAt) loginAttempts.delete(k);
      if (loginAttempts.size <= MAX_RATE_LIMIT_ENTRIES * 0.8) break;
    }
  }
  // ... existing code
}
```

---

## Testing Checklist

After implementing fixes:

- [ ] Test localStorage with corrupted data (manually edit in DevTools)
- [ ] Test auth refresh with multiple tabs open
- [ ] Test WebSocket reconnection by killing server 11 times
- [ ] Test .find() edge cases with missing items
- [ ] Test webhook with DNS rebinding domain (e.g., `1u.ms`)
- [ ] Run full test suite
- [ ] Check browser console for errors
- [ ] Monitor server logs for warnings

---

## Deployment

```bash
# 1. Implement fixes
# 2. Test locally
# 3. Commit
git add -A
git commit -m "fix: resolve P0 critical issues - JSON.parse, race conditions, SSRF"

# 4. Deploy
git push
docker-compose restart backend
```

---

**Status**: Ready for implementation  
**Next**: After P0, proceed to P1 (High priority) fixes
