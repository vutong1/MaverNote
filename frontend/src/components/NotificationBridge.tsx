'use client';

import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import type { Reminder } from '@/types';

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function vnMinuteKeyForDedupe() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const g = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

function showBrowserReminder(title: string, body: string, tag?: string) {
  if (typeof window === 'undefined' || localStorage.getItem('mavernote_browser_notify') === '0') return;
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  new Notification(title, { body, tag });
}

/** SSE (time-based reminders) + light geofence polling (location reminders with lat/lng). */
export default function NotificationBridge() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const locInsideRef = useRef<Record<string, boolean>>({});
  const locDedupeRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Don't connect SSE when not authenticated (avoids spurious errors on login page)
    if (!user) return;

    // The httpOnly auth cookie is sent automatically for same-origin requests.
    // No token query param needed (and avoids leaking token in server logs / URLs).
    // Use relative path so it always goes through the same origin (Nginx proxy).
    const streamUrl = '/api/notifications/stream';
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let cancelled = false;

    const onMessage = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as { type?: string; title?: string; body?: string; taskId?: string };
        if (data.type !== 'reminder') return;
        showBrowserReminder(data.title || 'Task reminder', data.body || '', data.taskId ? `task-${data.taskId}` : undefined);
      } catch {
        /* ignore */
      }
    };

    const onOpen = () => { attempt = 0; };
    const onError = () => {
      es?.removeEventListener('message', onMessage);
      es?.removeEventListener('open', onOpen);
      es?.removeEventListener('error', onError);
      es?.close();
      es = null;
      scheduleReconnect();
    };

    const connect = () => {
      if (cancelled) return;
      if (!navigator.onLine || document.visibilityState === 'hidden') {
        scheduleReconnect();
        return;
      }
      es?.close();
      try {
        es = new EventSource(streamUrl);
      } catch {
        scheduleReconnect();
        return;
      }
      es.addEventListener('message', onMessage);
      es.addEventListener('open', onOpen);
      es.addEventListener('error', onError);
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt++, 5));
      reconnectTimer = setTimeout(connect, delay);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !es) {
        attempt = 0;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Reconnect immediately when the network is restored after a suspension
    // (ERR_NETWORK_IO_SUSPENDED). Without this the exponential backoff can keep
    // the SSE disconnected for up to 30 s even though the network is back.
    const onOnline = () => {
      if (cancelled) return;
      attempt = 0;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (!es || es.readyState === EventSource.CLOSED) connect();
    };
    window.addEventListener('online', onOnline);

    connect();

    // When auth refreshes, reconnect SSE immediately with fresh cookie
    const onAuthRefreshed = () => {
      attempt = 0;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
      es = null;
      setTimeout(connect, 500); // small delay to let cookie settle
    };
    window.addEventListener('mavernote:auth-refreshed', onAuthRefreshed);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('mavernote:auth-refreshed', onAuthRefreshed);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.removeEventListener('message', onMessage);
      es?.removeEventListener('open', onOpen);
      es?.removeEventListener('error', onError);
      es?.close();
    };
  }, [user]); // re-run when auth state changes (login / logout)

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!user || !workspaceId) return; // don't poll when logged out or no workspace selected
    if (!('geolocation' in navigator)) return;

    let interval: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (localStorage.getItem('mavernote_browser_notify') === '0') return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

      let pos: GeolocationPosition;
      try {
        pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            maximumAge: 0,
            timeout: 15000,
          });
        });
      } catch {
        return;
      }

      const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      let feed: Array<{ id: string; title: string; reminders: Reminder[] }>;
      try {
        feed = await api.reminders.locationFeed(workspaceId);
      } catch {
        return;
      }

      const minuteK = vnMinuteKeyForDedupe();

      for (const task of feed) {
        for (const rem of task.reminders) {
          if (!rem || rem.type !== 'location') continue;
          if (typeof rem.lat !== 'number' || typeof rem.lng !== 'number') continue;
          if (rem.isDismissed) continue;
          const Rm = Math.max(30, rem.radiusMeters ?? 200);
          const dist = haversineM(here, { lat: rem.lat, lng: rem.lng });
          const inside = dist <= Rm;
          const key = `${task.id}:${rem.id}`;
          const prev = locInsideRef.current[key] ?? false;
          const trigArrive = rem.trigger !== 'leave' && inside && !prev;
          const trigLeave = rem.trigger === 'leave' && !inside && prev;
          locInsideRef.current[key] = inside;

          if (!trigArrive && !trigLeave) continue;

          const dedupeK = `${key}:${minuteK}:${trigArrive ? 'a' : 'l'}`;
          if (locDedupeRef.current[key] === dedupeK) continue;
          locDedupeRef.current[key] = dedupeK;

          const place = rem.placeName || 'saved place';
          const title = trigArrive ? 'Arrived' : 'Left area';
          const body = `${task.title} · ${place}`;
          showBrowserReminder(title, body, `loc-${task.id}-${rem.id}`);
        }
      }
    };

    interval = setInterval(tick, 75_000);
    void tick();

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
  }, [user, workspaceId]); // restart when auth or workspace changes

  return null;
}
