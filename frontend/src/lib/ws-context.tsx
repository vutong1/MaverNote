'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { WsServerMessage, WsEntityChange } from '@/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

// ---------------------------------------------------------------------------
// Derive the WS URL from the page origin at runtime (works behind proxies)
// ---------------------------------------------------------------------------
function getWsUrl(): string {
  if (typeof window === 'undefined') return '';
  const override = process.env.NEXT_PUBLIC_WS_URL;
  if (override) return override;
  // Always connect via the same origin — Nginx proxies /ws to backend:4000.
  // This works for both HTTP (local dev via Nginx) and HTTPS (production).
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const host = window.location.host; // includes port if non-default
  return `${proto}://${host}/ws`;
}

// ---------------------------------------------------------------------------
// Context value
// ---------------------------------------------------------------------------
export interface WsContextValue {
  /** Current connection status */
  status: 'connecting' | 'connected' | 'disconnected';
  /** Send a JSON message to the server */
  send: (msg: Record<string, unknown>) => void;
  /** Subscribe to workspace entity changes — returns unsubscribe fn */
  onEntityChange: (cb: (msg: WsEntityChange) => void) => () => void;
  /** Subscribe to any server message by type — returns unsubscribe fn */
  onMessage: (type: string, cb: (msg: WsServerMessage) => void) => () => void;
  /** Current user ID as reported by server auth-ok */
  userId: string | null;
}

const WsContext = createContext<WsContextValue>({
  status: 'disconnected',
  send: () => {},
  onEntityChange: () => () => {},
  onMessage: () => () => {},
  userId: null,
});

export const useWs = () => useContext(WsContext);

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------
export function WsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<WsContextValue['status']>('disconnected');
  const [userId, setUserId] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Map<string, Set<(msg: never) => void>>>(new Map());
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectDelay = useRef(1000);
  const intentionalClose = useRef(false);
  const reconnectAttempts = useRef(0);
  const MAX_RECONNECT_ATTEMPTS = 10;

  // Stable send function
  const send = useCallback((msg: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  // Subscribe to entity-change messages
  const onEntityChange = useCallback((cb: (msg: WsEntityChange) => void) => {
    const key = 'entity-change';
    if (!listenersRef.current.has(key)) listenersRef.current.set(key, new Set());
    const set = listenersRef.current.get(key)!;
    set.add(cb as never);
    return () => { set.delete(cb as never); };
  }, []);

  // Generic message listener
  const onMessage = useCallback((type: string, cb: (msg: WsServerMessage) => void) => {
    if (!listenersRef.current.has(type)) listenersRef.current.set(type, new Set());
    const set = listenersRef.current.get(type)!;
    set.add(cb as never);
    return () => { set.delete(cb as never); };
  }, []);

  const connectingRef = useRef(false);
  const unmountedRef = useRef(false);
  // Track consecutive ticket failures to apply longer backoff
  const ticketFailCount = useRef(0);

  const connectRef = useRef<(() => Promise<void>) | null>(null);

  const connect = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (!user) return;
    if (connectingRef.current) return;
    if (unmountedRef.current) return;
    connectingRef.current = true;
    const baseUrl = getWsUrl();
    if (!baseUrl) { connectingRef.current = false; return; }

    let url = baseUrl;
    try {
      const { ticket } = await api.auth.wsTicket();
      if (ticket) url = `${baseUrl}?token=${encodeURIComponent(ticket)}`;
      ticketFailCount.current = 0;
    } catch (err) {
      const httpStatus = (err as Error & { httpStatus?: number }).httpStatus;
      if (httpStatus === 401) {
        try {
          await api.auth.refresh();
          const { ticket } = await api.auth.wsTicket();
          if (ticket) url = `${baseUrl}?token=${encodeURIComponent(ticket)}`;
          ticketFailCount.current = 0;
        } catch {
          connectingRef.current = false;
          return;
        }
      } else {
        // 5xx / 502 / network error — backend is struggling.
        // Do NOT immediately try connecting without a ticket; schedule a delayed retry instead.
        ticketFailCount.current++;
        connectingRef.current = false;
        if (unmountedRef.current) return;
        const backoff = Math.min(2000 * Math.pow(2, ticketFailCount.current - 1), 60000);
        reconnectTimer.current = setTimeout(() => connectRef.current?.(), backoff);
        return;
      }
    }

    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      setStatus('connecting');

      ws.onopen = () => {
        connectingRef.current = false;
        setStatus('connected');
        reconnectDelay.current = 1000;
        reconnectAttempts.current = 0;
        ticketFailCount.current = 0;
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as WsServerMessage;
          if (msg.type === 'auth-ok' && 'user_id' in msg) {
            setUserId(msg.user_id);
          }
          if (msg.type === 'auth-error') {
            api.auth.refresh().then(() => {
              ws.close();
            }).catch(() => {
              intentionalClose.current = true;
              ws.close();
            });
            return;
          }
          const set = listenersRef.current.get(msg.type);
          if (set) set.forEach((cb) => (cb as (m: WsServerMessage) => void)(msg));
        } catch {
          // ignore non-JSON messages
        }
      };

      ws.onclose = () => {
        connectingRef.current = false;
        setStatus('disconnected');
        wsRef.current = null;
        if (intentionalClose.current) {
          intentionalClose.current = false;
          reconnectAttempts.current = 0;
          return;
        }
        if (unmountedRef.current) return;

        if (reconnectAttempts.current >= MAX_RECONNECT_ATTEMPTS) {
          // Hit max attempts — wait longer then reset and try again
          reconnectTimer.current = setTimeout(() => {
            reconnectAttempts.current = 0;
            reconnectDelay.current = 1000;
            connectRef.current?.();
          }, 60000);
          return;
        }
        
        reconnectAttempts.current++;
        const delay = reconnectDelay.current;
        reconnectDelay.current = Math.min(delay * 2, 30000);
        reconnectTimer.current = setTimeout(() => connectRef.current?.(), delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      connectingRef.current = false;
      setStatus('disconnected');
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  useEffect(() => {
    if (!user) {
      // Not logged in — close any existing connection
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
      wsRef.current = null;
      const t = setTimeout(() => {
        setStatus('disconnected');
        setUserId(null);
      }, 0);
      listenersRef.current = new Map();
      return () => clearTimeout(t);
    }

    // Reset unmounted flag so reconnection works after re-login without full page reload
    unmountedRef.current = false;
    intentionalClose.current = false;
    reconnectDelay.current = 1000;
    reconnectAttempts.current = 0;

    const t = setTimeout(() => {
      connectRef.current?.();
    }, 0);

    // When auth refreshes, reconnect with a fresh ticket
    const onAuthRefreshed = () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      reconnectDelay.current = 1000;
      wsRef.current?.close();
    };
    window.addEventListener('mavernote:auth-refreshed', onAuthRefreshed);

    return () => {
      clearTimeout(t);
      unmountedRef.current = true;
      window.removeEventListener('mavernote:auth-refreshed', onAuthRefreshed);
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      intentionalClose.current = true;
      wsRef.current?.close();
    };
  }, [connect, user]);

  const value: WsContextValue = { status, send, onEntityChange, onMessage, userId };

  return <WsContext.Provider value={value}>{children}</WsContext.Provider>;
}
