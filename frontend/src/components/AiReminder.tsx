'use client';

/**
 * AiReminder — Proactive, autonomous deadline alert system.
 *
 * Completely independent from the existing reminders/notifications system.
 * Polls tasks every 60 s, compares the current system clock against
 * task.estimate_deadline (DD/MM/YYYY), and surfaces floating toasts for
 * tasks due in ≤7 days, ≤3 days, or ≤1 day.
 *
 * Dismissals are persisted in localStorage so the same alert is never
 * shown again on the same day for the same task + threshold.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlarmClock, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import type { Task } from '@/types';

// ── Types ──────────────────────────────────────────────────────────────────

interface Alert {
  key: string;          // unique: `${taskId}_${level}`
  taskId: string;
  taskTitle: string;
  daysLeft: number;
  level: 'danger' | 'warning' | 'info';
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Parse DD/MM/YYYY → midnight local Date, or null if invalid. */
function parseDeadline(raw: string | undefined | null): Date | null {
  if (!raw) return null;
  const parts = raw.split('/');
  if (parts.length !== 3) return null;
  const [dd, mm, yyyy] = parts.map(Number);
  if (!dd || !mm || !yyyy || isNaN(dd) || isNaN(mm) || isNaN(yyyy)) return null;
  return new Date(yyyy, mm - 1, dd);
}

/** Days until `target` from the start of today (negative = overdue). */
function daysUntil(target: Date): number {
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((targetMidnight.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24));
}

/** Build the localStorage key for storing per-day dismissals. */
function dismissKey(taskId: string, level: string): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `ai_reminder_${taskId}_${level}_${today}`;
}

function isDismissed(taskId: string, level: string): boolean {
  if (typeof window === 'undefined') return false;
  return !!localStorage.getItem(dismissKey(taskId, level));
}

function dismiss(taskId: string, level: string) {
  if (typeof window === 'undefined') return;
  // Keep a simple string flag; clean up old keys lazily on next load
  localStorage.setItem(dismissKey(taskId, level), '1');
}

/** Scan tasks and build the current alert list. */
function buildAlerts(tasks: Task[]): Alert[] {
  const alerts: Alert[] = [];
  for (const t of tasks) {
    if (t.status === 'Completed') continue;
    const deadline = parseDeadline(t.estimate_deadline);
    if (!deadline) continue;
    const d = daysUntil(deadline);

    // Three thresholds: ≤1 day (danger), ≤3 days (warning), ≤7 days (info)
    let level: Alert['level'] | null = null;
    let levelKey: string | null = null;

    if (d <= 1) {
      level = 'danger';
      levelKey = '1d';
    } else if (d <= 3) {
      level = 'warning';
      levelKey = '3d';
    } else if (d <= 7) {
      level = 'info';
      levelKey = '7d';
    }

    if (!level || !levelKey) continue;
    if (isDismissed(t.id, levelKey)) continue;

    alerts.push({
      key: `${t.id}_${levelKey}`,
      taskId: t.id,
      taskTitle: t.title,
      daysLeft: d,
      level,
    });
  }
  // Sort: most urgent first, limit to 5 to avoid flooding
  return alerts.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 5);
}

// ── Component ──────────────────────────────────────────────────────────────

export default function AiReminder() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const check = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const tasks = await api.tasks.list(workspaceId, {
        status_ne: 'Completed',
        deadline_within_days: '7',
        limit: '500',
      });
      setAlerts(buildAlerts(tasks));
    } catch {
      // Silent: don't surface polling errors to the user
    }
  }, [workspaceId]);

  // Initial check + polling every 60 s
  useEffect(() => {
    void check();
    intervalRef.current = setInterval(() => void check(), 60_000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [check]);

  const handleDismiss = (alert: Alert) => {
    const levelKey = alert.level === 'danger' ? '1d' : alert.level === 'warning' ? '3d' : '7d';
    dismiss(alert.taskId, levelKey);
    setAlerts((prev) => prev.filter((a) => a.key !== alert.key));
  };

  if (alerts.length === 0) return null;

  return (
    <div
      className="fixed bottom-32 right-4 z-50 flex flex-col gap-2 pointer-events-none"
      aria-live="polite"
      aria-label="Deadline reminders"
    >
      {alerts.map((alert) => (
        <AlertToast key={alert.key} alert={alert} onDismiss={handleDismiss} />
      ))}
    </div>
  );
}

// ── Single toast ───────────────────────────────────────────────────────────

function AlertToast({
  alert,
  onDismiss,
}: {
  alert: Alert;
  onDismiss: (a: Alert) => void;
}) {
  const colors: Record<Alert['level'], { bg: string; border: string; text: string; icon: string }> = {
    danger:  { bg: 'color-mix(in srgb, var(--error) 10%, var(--bg-secondary))',    border: 'color-mix(in srgb, var(--error) 35%, transparent)',   text: 'var(--error)',   icon: 'var(--error)' },
    warning: { bg: 'color-mix(in srgb, var(--warning) 10%, var(--bg-secondary))', border: 'color-mix(in srgb, var(--warning) 35%, transparent)', text: 'var(--warning)', icon: 'var(--warning)' },
    info:    { bg: 'color-mix(in srgb, var(--primary) 8%, var(--bg-secondary))',   border: 'color-mix(in srgb, var(--primary) 25%, transparent)',  text: 'var(--primary)', icon: 'var(--primary)' },
  };
  const c = colors[alert.level];

  const label =
    alert.daysLeft < 0
      ? 'Overdue!'
      : alert.daysLeft === 0
      ? 'Due today!'
      : alert.daysLeft === 1
      ? 'Due tomorrow'
      : `Due in ${alert.daysLeft} days`;

  return (
    <div
      className="pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 shadow-lg max-w-[320px] w-full
                 animate-in slide-in-from-right-4 fade-in duration-300"
      style={{
        background: c.bg,
        border: `1px solid ${c.border}`,
      }}
    >
      <AlarmClock size={15} style={{ color: c.icon }} className="shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-bold" style={{ color: c.text }}>
          {label}
        </p>
        <p
          className="text-[12px] truncate mt-0.5"
          style={{ color: 'var(--text-primary)' }}
          title={alert.taskTitle}
        >
          {alert.taskTitle}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onDismiss(alert)}
        className="shrink-0 p-0.5 rounded-md hover:bg-black/10 transition-colors"
        style={{ color: 'var(--text-tertiary)' }}
        aria-label="Dismiss reminder"
      >
        <X size={13} />
      </button>
    </div>
  );
}
