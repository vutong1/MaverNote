'use client';

/**
 * One-time (per device) prompt to enable Web Notifications.
 * - Native permission dialog only appears after a user gesture (button click).
 * - If permission is already granted, nothing is shown.
 * - "Not now" stores a flag so we do not nag again.
 */
import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '@/lib/auth-context';
import { Bell, X } from 'lucide-react';

const STORAGE_DISMISSED = 'mavernote_notify_prompt_dismissed';

function secureEnoughForNotifications(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export default function BrowserNotificationPrompt() {
  const { user, loading } = useAuth();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);

  const evaluate = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!secureEnoughForNotifications()) return;
    if (typeof Notification === 'undefined') return;
    const p = Notification.permission;
    if (p === 'granted') return;
    if (p === 'denied') return;
    try {
      if (localStorage.getItem(STORAGE_DISMISSED) === '1') return;
    } catch {
      /* ignore */
    }
    setVisible(true);
  }, []);

  useEffect(() => {
    if (loading || !user) {
      setVisible(false);
      return;
    }
    const t = window.setTimeout(evaluate, 600);
    return () => clearTimeout(t);
  }, [user, loading, evaluate]);

  // Hide if permission flips to granted (e.g. user enabled it in Settings in another tab).
  useEffect(() => {
    if (!visible) return;
    const check = () => {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        setVisible(false);
      }
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [visible]);

  const dismiss = useCallback(() => {
    setVisible(false);
    try {
      localStorage.setItem(STORAGE_DISMISSED, '1');
    } catch {
      /* ignore */
    }
  }, []);

  const onAllow = async () => {
    if (typeof Notification === 'undefined') return;
    setBusy(true);
    try {
      const p = await Notification.requestPermission();
      if (p === 'granted') {
        try {
          localStorage.removeItem('mavernote_browser_notify');
        } catch {
          /* ignore */
        }
        setVisible(false);
        try {
          new Notification('MaverNote', {
            body: 'Desktop notifications are enabled. You will see reminders here when the tab is open.',
            tag: 'mavernote-notify-enabled',
          });
        } catch {
          /* ignore demo notification failure */
        }
      } else {
        dismiss();
      }
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <div
      className="fixed bottom-4 left-4 right-4 z-[100] flex justify-center pointer-events-none px-2 sm:px-0"
      role="dialog"
      aria-labelledby="notify-prompt-title"
      aria-describedby="notify-prompt-desc"
    >
      <div
        className="pointer-events-auto relative max-w-lg w-full rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-4 shadow-lg"
        style={{ boxShadow: '0 8px 32px rgba(0,0,0,0.12)' }}
      >
        <button
          type="button"
          onClick={dismiss}
          className="absolute right-2 top-2 rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)]"
          aria-label="Dismiss"
        >
          <X size={16} />
        </button>
        <div className="flex flex-col gap-3 pr-8 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex shrink-0 items-start gap-3 sm:items-center">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--primary-light)] text-[var(--primary)]">
              <Bell size={20} aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p id="notify-prompt-title" className="text-[14px] font-semibold text-[var(--text-primary)]">
                Enable desktop notifications?
              </p>
              <p id="notify-prompt-desc" className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                Get task reminders in your system notification area when this site is open. You can change this anytime in Settings.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:flex-col sm:items-stretch">
            <button
              type="button"
              onClick={dismiss}
              className="inline-flex items-center justify-center rounded-lg bg-[var(--sidebar-hover)] px-3 py-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--border-color)]"
            >
              Not now
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onAllow}
              className="inline-flex items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? '…' : 'Allow notifications'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
