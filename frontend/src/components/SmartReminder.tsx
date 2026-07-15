'use client';

/**
 * SmartReminder — Proactive, autonomous deadline alert overlay.
 *
 * Compares PC system clock against task.estimate_deadline (DD/MM/YYYY)
 * and surfaces four alert layers:
 *
 *  1. Modal popup   – once per workspace session when urgent tasks are detected
 *  2. Counter badge – fixed floating button; respects --dock-clearance-r
 *  3. Detail panel  – slide-in drawer with grouped urgency list
 *  4. Toast stack   – appears when NEW alerts are detected after page load
 *
 * Thresholds: overdue | ≤1 day | ≤3 days | ≤7 days
 * Dismissals: persisted in localStorage per task per threshold per calendar day.
 * Snooze: persisted as epoch timestamp in localStorage; supports 1h and tomorrow.
 * Task click: dispatches 'smart-reminder:focus-task' custom event for workspace page.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlarmClock, CheckCircle2, ChevronRight, Clock, Timer, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import type { Task } from '@/types';

// ── Types ──────────────────────────────────────────────────────────────────

type UrgencyLevel = 'overdue' | 'danger' | 'warning' | 'info';

interface Alert {
  key: string;
  taskId: string;
  taskTitle: string;
  projectName: string;
  daysLeft: number;
  level: UrgencyLevel;
  levelKey: string;
}

interface UrgencyConfig {
  label: string;
  color: string;
  bg: string;
  border: string;
}

// ── Urgency config ─────────────────────────────────────────────────────────

const URGENCY: Record<UrgencyLevel, UrgencyConfig> = {
  overdue: {
    label: 'Overdue',
    color: 'var(--error)',
    bg: 'color-mix(in srgb, var(--error) 10%, var(--bg-secondary))',
    border: 'color-mix(in srgb, var(--error) 30%, transparent)',
  },
  danger: {
    label: 'Today / Tomorrow',
    color: 'var(--error)',
    bg: 'color-mix(in srgb, var(--error) 7%, var(--bg-secondary))',
    border: 'color-mix(in srgb, var(--error) 22%, transparent)',
  },
  warning: {
    label: 'Within 3 days',
    color: 'var(--warning)',
    bg: 'color-mix(in srgb, var(--warning) 8%, var(--bg-secondary))',
    border: 'color-mix(in srgb, var(--warning) 25%, transparent)',
  },
  info: {
    label: 'This week',
    color: 'var(--primary)',
    bg: 'color-mix(in srgb, var(--primary) 6%, var(--bg-secondary))',
    border: 'color-mix(in srgb, var(--primary) 20%, transparent)',
  },
};

// ── Helpers ────────────────────────────────────────────────────────────────

function parseDeadline(raw?: string | null): Date | null {
  if (!raw) return null;
  const p = raw.split('/');
  if (p.length !== 3) return null;
  const [dd, mm, yyyy] = p.map(Number);
  if (!dd || !mm || !yyyy || isNaN(dd) || isNaN(mm) || isNaN(yyyy)) return null;
  return new Date(yyyy, mm - 1, dd);
}

function daysUntil(target: Date): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tgt = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((tgt.getTime() - today.getTime()) / 86_400_000);
}

export function dayLabel(d: number): string {
  if (d < 0) return `${Math.abs(d)} day${Math.abs(d) !== 1 ? 's' : ''} overdue`;
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  return `${d} day${d !== 1 ? 's' : ''} left`;
}

function msUntilTomorrow(): number {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return tomorrow.getTime() - now.getTime();
}

// ── Dismiss helpers ────────────────────────────────────────────────────────

const LS_DISMISS_PREFIX = 'smart_reminder_dismiss_';
const LS_SNOOZE_PREFIX  = 'smart_reminder_snooze_';

function dismissKey(taskId: string, levelKey: string) {
  return `${LS_DISMISS_PREFIX}${taskId}_${levelKey}_${new Date().toISOString().slice(0, 10)}`;
}
function snoozeKey(taskId: string, levelKey: string) {
  return `${LS_SNOOZE_PREFIX}${taskId}_${levelKey}`;
}

function checkDismissed(taskId: string, levelKey: string): boolean {
  if (typeof window === 'undefined') return false;
  return !!localStorage.getItem(dismissKey(taskId, levelKey));
}

function checkSnoozed(taskId: string, levelKey: string): boolean {
  if (typeof window === 'undefined') return false;
  const until = localStorage.getItem(snoozeKey(taskId, levelKey));
  if (!until) return false;
  return Date.now() < Number(until);
}

function storeDismissed(taskId: string, levelKey: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(dismissKey(taskId, levelKey), '1');
}

function storeSnooze(taskId: string, levelKey: string, ms: number): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(snoozeKey(taskId, levelKey), String(Date.now() + ms));
}

// ── Build alerts ───────────────────────────────────────────────────────────

function buildAlerts(tasks: Task[]): Alert[] {
  const result: Alert[] = [];
  for (const t of tasks) {
    if (t.status === 'Completed') continue;
    const deadline = parseDeadline(t.estimate_deadline);
    if (!deadline) continue;
    const d = daysUntil(deadline);

    let level: UrgencyLevel;
    let levelKey: string;
    if (d < 0)      { level = 'overdue'; levelKey = 'overdue'; }
    else if (d <= 1) { level = 'danger';  levelKey = '1d'; }
    else if (d <= 3) { level = 'warning'; levelKey = '3d'; }
    else if (d <= 7) { level = 'info';    levelKey = '7d'; }
    else continue;

    if (checkDismissed(t.id, levelKey) || checkSnoozed(t.id, levelKey)) continue;

    result.push({
      key: `${t.id}_${levelKey}`,
      taskId: t.id,
      taskTitle: t.title,
      projectName: t.work_for || '',
      daysLeft: d,
      level,
      levelKey,
    });
  }
  return result.sort((a, b) => a.daysLeft - b.daysLeft);
}

function groupByUrgency(alerts: Alert[]) {
  return {
    overdue:  alerts.filter(a => a.daysLeft < 0),
    critical: alerts.filter(a => a.daysLeft >= 0 && a.daysLeft <= 1),
    warning:  alerts.filter(a => a.daysLeft >= 2 && a.daysLeft <= 3),
    info:     alerts.filter(a => a.daysLeft >= 4 && a.daysLeft <= 7),
  };
}

// ── Main component ─────────────────────────────────────────────────────────

export default function SmartReminder() {
  const [alerts, setAlerts]       = useState<Alert[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [showPanel, setShowPanel] = useState(false);
  const [toasts, setToasts]       = useState<Alert[]>([]);
  const prevKeysRef    = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const runCheck = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const tasks = await api.tasks.list(workspaceId, {
        status_ne: 'Completed',
        deadline_within_days: '7',
        limit: '500',
      });
      const next = buildAlerts(tasks);
      setAlerts(next);

      if (!initializedRef.current) {
        initializedRef.current = true;
        prevKeysRef.current = new Set(next.map(a => a.key));
        if (next.length > 0 && !sessionStorage.getItem(`smart_reminder_shown_${workspaceId}`)) {
          sessionStorage.setItem(`smart_reminder_shown_${workspaceId}`, '1');
          setShowModal(true);
        }
      } else {
        const incoming = next.filter(a => !prevKeysRef.current.has(a.key));
        prevKeysRef.current = new Set(next.map(a => a.key));
        if (incoming.length > 0) {
          setToasts(prev => [...incoming, ...prev].slice(0, 4));
        }
      }
    } catch {
      // silent
    }
  }, [workspaceId]);

  // Reset on workspace change
  useEffect(() => {
    initializedRef.current = false;
    prevKeysRef.current = new Set();
    setAlerts([]);
    setToasts([]);
    setShowModal(false);
    setShowPanel(false);
  }, [workspaceId]);

  // Poll every 60 s
  useEffect(() => {
    void runCheck();
    const id = setInterval(() => void runCheck(), 60_000);
    return () => clearInterval(id);
  }, [runCheck]);

  // Auto-remove oldest toast after 8 s
  useEffect(() => {
    if (toasts.length === 0) return;
    const t = setTimeout(() => setToasts(prev => prev.slice(0, -1)), 8000);
    return () => clearTimeout(t);
  }, [toasts]);

  const dismissAlert = useCallback((alert: Alert) => {
    storeDismissed(alert.taskId, alert.levelKey);
    setAlerts(prev => prev.filter(a => a.key !== alert.key));
    setToasts(prev => prev.filter(a => a.key !== alert.key));
  }, []);

  const completeAlert = useCallback(async (alert: Alert) => {
    try {
      await api.tasks.update(alert.taskId, { status: 'Completed' });
    } catch {
      // silent — still remove from UI
    }
    // Remove all alerts for this task (could be in multiple level keys)
    setAlerts(prev => prev.filter(a => a.taskId !== alert.taskId));
    setToasts(prev => prev.filter(a => a.taskId !== alert.taskId));
  }, []);

  const snoozeAlert = useCallback((alert: Alert, ms: number) => {
    storeSnooze(alert.taskId, alert.levelKey, ms);
    setAlerts(prev => prev.filter(a => a.key !== alert.key));
    setToasts(prev => prev.filter(a => a.key !== alert.key));
  }, []);

  const dismissAll = useCallback(() => {
    alerts.forEach(a => storeDismissed(a.taskId, a.levelKey));
    setAlerts([]);
    setToasts([]);
    setShowModal(false);
    setShowPanel(false);
  }, [alerts]);

  const handleTaskClick = useCallback((taskId: string) => {
    window.dispatchEvent(new CustomEvent('smart-reminder:focus-task', { detail: taskId }));
    setShowModal(false);
    setShowPanel(false);
  }, []);

  const criticalCount = alerts.filter(a => a.level === 'overdue' || a.level === 'danger').length;
  const warnCount     = alerts.filter(a => a.level === 'warning').length;
  const badgeColor    = criticalCount > 0 ? 'var(--error)' : warnCount > 0 ? 'var(--warning)' : 'var(--primary)';

  return (
    <>
      {/* ── Layer 1: Session-open modal ── */}
      {showModal && alerts.length > 0 && (
        <ReminderModal
          alerts={alerts}
          onDismiss={dismissAlert}
          onSnooze={snoozeAlert}
          onComplete={completeAlert}
          onDismissAll={dismissAll}
          onClose={() => setShowModal(false)}
          onViewAll={() => { setShowModal(false); setShowPanel(true); }}
          onTaskClick={handleTaskClick}
        />
      )}

      {/* ── Layer 2: Floating counter badge ── */}
      {alerts.length > 0 && !showModal && (
        <button
          type="button"
          onClick={() => setShowPanel(p => !p)}
          className="fixed top-[66px] z-[55] flex items-center gap-2 rounded-xl px-3 py-2 shadow-xl transition-all duration-200 hover:scale-105 active:scale-95"
          style={{
            right: 'calc(var(--dock-clearance-r, 0px) + var(--ceo-panel-width, 0px) + 16px)',
            transition: 'right 0.38s cubic-bezier(0.34, 1.2, 0.64, 1)',
            background: 'var(--bg-secondary)',
            border: `1.5px solid ${badgeColor}`,
            boxShadow: `0 0 0 3px color-mix(in srgb, ${badgeColor} 15%, transparent), 0 4px 16px rgba(0,0,0,0.15)`,
          }}
          aria-label={`Smart Reminder: ${alerts.length} deadline${alerts.length > 1 ? 's' : ''}`}
        >
          <span className="relative">
            <AlarmClock size={15} style={{ color: badgeColor }} />
            {criticalCount > 0 && (
              <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full animate-pulse" style={{ background: 'var(--error)' }} />
            )}
          </span>
          <span className="text-[12px] font-bold tabular-nums" style={{ color: badgeColor }}>
            {alerts.length}
          </span>
          <span className="text-[11px] font-semibold hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>
            Smart Reminder
          </span>
          <ChevronRight size={11} style={{ color: 'var(--text-tertiary)' }} className="hidden sm:block" />
        </button>
      )}

      {/* ── Layer 3: Slide-in detail panel ── */}
      {showPanel && (
        <ReminderPanel
          alerts={alerts}
          onDismiss={dismissAlert}
          onSnooze={snoozeAlert}
          onComplete={completeAlert}
          onDismissAll={dismissAll}
          onClose={() => setShowPanel(false)}
          onTaskClick={handleTaskClick}
        />
      )}

      {/* ── Layer 4: Toast stack — anchored right below the floating badge ── */}
      {toasts.length > 0 && (
        <div
          className="fixed top-[112px] z-[56] flex flex-col gap-2 pointer-events-none"
          style={{
            right: 'calc(var(--dock-clearance-r, 0px) + var(--ceo-panel-width, 0px) + 16px)',
            transition: 'right 0.38s cubic-bezier(0.34, 1.2, 0.64, 1)',
          }}
        >
          {toasts.map(alert => (
            <ReminderToast
              key={alert.key}
              alert={alert}
              onDismiss={() => setToasts(prev => prev.filter(a => a.key !== alert.key))}
            />
          ))}
        </div>
      )}
    </>
  );
}

// ── Layer 1 — Session modal ───────────────────────────────────────────────

function ReminderModal({
  alerts, onDismiss, onSnooze, onComplete, onDismissAll, onClose, onViewAll, onTaskClick,
}: {
  alerts: Alert[];
  onDismiss: (a: Alert) => void;
  onSnooze: (a: Alert, ms: number) => void;
  onComplete: (a: Alert) => void;
  onDismissAll: () => void;
  onClose: () => void;
  onViewAll: () => void;
  onTaskClick: (taskId: string) => void;
}) {
  const groups = groupByUrgency(alerts);
  const criticalTotal = groups.overdue.length + groups.critical.length;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 mav-soft-overlay"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative w-full max-w-md rounded-2xl overflow-hidden shadow-2xl animate-in zoom-in-95 fade-in duration-300 glass-surface-strong"
      >
        {/* Header */}
        <div
          className="px-6 py-5 flex items-start gap-3"
          style={{
            background: criticalTotal > 0
              ? 'color-mix(in srgb, var(--error) 8%, var(--bg-secondary))'
              : 'color-mix(in srgb, var(--warning) 6%, var(--bg-secondary))',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: criticalTotal > 0 ? 'var(--error)' : 'var(--warning)' }}
          >
            <AlarmClock size={18} color="white" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-bold" style={{ letterSpacing: '-0.02em' }}>Smart Reminder</p>
            <p className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {alerts.length} task{alerts.length > 1 ? 's' : ''} upcoming
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors shrink-0" style={{ color: 'var(--text-tertiary)' }}>
            <X size={15} />
          </button>
        </div>

        {/* Urgency groups */}
        <div className="overflow-y-auto max-h-[56vh] px-5 py-4 space-y-4">
          <AlertGroup title="Overdue"          items={groups.overdue}  level="overdue"  onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="Today / Tomorrow" items={groups.critical} level="danger"   onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="Next 3 days"      items={groups.warning}  level="warning"  onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="This week"        items={groups.info}     level="info"     onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
        </div>

        {/* Footer */}
        <div className="px-5 py-4 flex items-center justify-between gap-3 border-t border-[var(--border-color)]" style={{ background: 'var(--bg-secondary)' }}>
          <button type="button" onClick={onDismissAll} className="text-[12px] px-3 py-1.5 rounded-lg border hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)', borderColor: 'var(--border-color)' }}>
            Dismiss all today
          </button>
          <button type="button" onClick={onViewAll} className="btn-apple-primary text-[12px] px-4 py-[7px] flex items-center gap-1.5">
            <AlarmClock size={12} /> View all
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Layer 3 — Detail panel ────────────────────────────────────────────────

function ReminderPanel({
  alerts, onDismiss, onSnooze, onComplete, onDismissAll, onClose, onTaskClick,
}: {
  alerts: Alert[];
  onDismiss: (a: Alert) => void;
  onSnooze: (a: Alert, ms: number) => void;
  onComplete: (a: Alert) => void;
  onDismissAll: () => void;
  onClose: () => void;
  onTaskClick: (taskId: string) => void;
}) {
  const groups = groupByUrgency(alerts);

  return (
    <>
      <div className="fixed inset-0 z-[60] mav-soft-overlay" onClick={onClose} />
      <div
        className="fixed top-0 bottom-0 z-[61] w-full max-w-sm flex flex-col shadow-2xl animate-in slide-in-from-right-4 duration-300 glass-surface-strong"
        style={{ right: 'var(--ceo-panel-width, 0px)', borderLeft: '1px solid var(--border-color)', transition: 'right 0.38s cubic-bezier(0.34, 1.2, 0.64, 1)' }}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-[var(--border-color)] shrink-0" style={{ background: 'var(--bg-secondary)' }}>
          <AlarmClock size={16} style={{ color: 'var(--primary)' }} />
          <div className="flex-1 min-w-0">
            <p className="text-[14px] font-bold" style={{ letterSpacing: '-0.01em' }}>Smart Reminder</p>
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              {alerts.length} task{alerts.length > 1 ? 's' : ''} need attention
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }}>
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          <AlertGroup title="Overdue"          items={groups.overdue}  level="overdue"  onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="Today / Tomorrow" items={groups.critical} level="danger"   onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="Next 3 days"      items={groups.warning}  level="warning"  onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          <AlertGroup title="This week"        items={groups.info}     level="info"     onDismiss={onDismiss} onSnooze={onSnooze} onComplete={onComplete} onTaskClick={onTaskClick} />
          {alerts.length === 0 && (
            <div className="text-center py-12" style={{ color: 'var(--text-tertiary)' }}>
              <AlarmClock size={28} className="mx-auto mb-2 opacity-30" />
              <p className="text-[13px]">No upcoming deadlines</p>
            </div>
          )}
        </div>

        {alerts.length > 0 && (
          <div className="shrink-0 px-4 py-3 border-t border-[var(--border-color)]" style={{ background: 'var(--bg-secondary)' }}>
            <button type="button" onClick={onDismissAll} className="w-full text-[12px] py-2 rounded-xl border hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)', borderColor: 'var(--border-color)' }}>
              Dismiss all today
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// ── Shared: urgency group ─────────────────────────────────────────────────

function AlertGroup({
  title, items, level, onDismiss, onSnooze, onComplete, onTaskClick,
}: {
  title: string;
  items: Alert[];
  level: UrgencyLevel;
  onDismiss: (a: Alert) => void;
  onSnooze: (a: Alert, ms: number) => void;
  onComplete: (a: Alert) => void;
  onTaskClick: (taskId: string) => void;
}) {
  const [snoozeMenu, setSnoozeMenu] = useState<string | null>(null);

  if (items.length === 0) return null;
  const cfg = URGENCY[level];

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide px-1" style={{ color: cfg.color }}>
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.color }} aria-hidden />
        {title}
      </p>
      {items.map(alert => (
        <div key={alert.key}>
          {/* Main row */}
          <div
            className="flex items-start gap-3 rounded-xl px-3.5 py-3 cursor-pointer transition-opacity hover:opacity-80"
            style={{ background: cfg.bg, border: `1px solid ${cfg.border}` }}
            onClick={() => onTaskClick(alert.taskId)}
          >
            <Clock size={13} style={{ color: cfg.color }} className="shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
                {alert.taskTitle}
              </p>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <span className="text-[11px] font-bold" style={{ color: cfg.color }}>
                  {dayLabel(alert.daysLeft)}
                </span>
                {alert.projectName && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium" style={{ color: 'var(--text-tertiary)', background: 'var(--sidebar-hover)' }}>
                    {alert.projectName}
                  </span>
                )}
              </div>
            </div>
            {/* Complete button */}
            <button
              type="button"
              onClick={e => { e.stopPropagation(); void onComplete(alert); }}
              className="p-1 rounded-md shrink-0 hover:bg-black/10 transition-colors"
              style={{ color: 'var(--success, #22c55e)' }}
              aria-label="Mark as complete"
              title="Mark as complete"
            >
              <CheckCircle2 size={14} />
            </button>
            {/* Snooze button */}
            <button
              type="button"
              onClick={e => { e.stopPropagation(); setSnoozeMenu(snoozeMenu === alert.key ? null : alert.key); }}
              className="p-1 rounded-md shrink-0 hover:bg-black/10 transition-colors"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="Snooze"
              title="Snooze"
            >
              <Timer size={12} />
            </button>
            {/* Dismiss button */}
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onDismiss(alert); }}
              className="p-1 rounded-md shrink-0 hover:bg-black/10 transition-colors"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="Dismiss today"
              title="Dismiss today"
            >
              <X size={12} />
            </button>
          </div>

          {/* Snooze dropdown */}
          {snoozeMenu === alert.key && (
            <div
              className="flex gap-2 px-3.5 py-2 rounded-b-xl -mt-1"
              style={{ background: cfg.bg, borderLeft: `1px solid ${cfg.border}`, borderRight: `1px solid ${cfg.border}`, borderBottom: `1px solid ${cfg.border}` }}
            >
              <span className="text-[10px] font-semibold self-center mr-1" style={{ color: 'var(--text-tertiary)' }}>Snooze:</span>
              {[
                { label: '1 hour',    ms: 60 * 60 * 1000 },
                { label: 'Tomorrow', ms: msUntilTomorrow() },
              ].map(opt => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => { onSnooze(alert, opt.ms); setSnoozeMenu(null); }}
                  className="text-[11px] px-2.5 py-1 rounded-lg border transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ borderColor: cfg.border, color: cfg.color, fontWeight: 600 }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Layer 4 — Toast ───────────────────────────────────────────────────────

function ReminderToast({ alert, onDismiss }: { alert: Alert; onDismiss: () => void }) {
  const cfg = URGENCY[alert.level];
  return (
    <div
      className="pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 shadow-xl max-w-[300px] w-full animate-in slide-in-from-right-4 fade-in duration-300"
      style={{ background: cfg.bg, border: `1px solid ${cfg.border}` }}
    >
      <AlarmClock size={14} style={{ color: cfg.color }} className="shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-bold" style={{ color: cfg.color }}>
          Smart Reminder — {dayLabel(alert.daysLeft)}
        </p>
        <p className="text-[12px] truncate mt-0.5 font-medium" style={{ color: 'var(--text-primary)' }} title={alert.taskTitle}>
          {alert.taskTitle}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 p-0.5 rounded-md hover:bg-black/10 transition-colors"
        style={{ color: 'var(--text-tertiary)' }}
        aria-label="Dismiss"
      >
        <X size={12} />
      </button>
    </div>
  );
}
