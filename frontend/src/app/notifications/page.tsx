'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Activity,
  Bell,
  Clock,
  Radio,
  RefreshCw,
  Server,
  Trash2,
  Webhook,
  AlertTriangle,
  ChevronRight,
} from 'lucide-react';
import { api, API_ORIGIN } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';

/** Resolves the display origin for same-origin (rewrite) or external API mode. */
const SSE_DISPLAY_ORIGIN = API_ORIGIN || (typeof window !== 'undefined' ? window.location.origin : '');

function formatFireTime(ms: number) {
  try {
    return new Date(ms).toLocaleString('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

export default function NotificationsAdminPage() {
  return <AuthGuard><NotificationsInner /></AuthGuard>;
}

function NotificationsInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof api.notifications.overview>> | null>(null);
  const [log, setLog] = useState<Awaited<ReturnType<typeof api.notifications.deliveryLog>> | null>(null);
  const [tasks, setTasks] = useState<Awaited<ReturnType<typeof api.notifications.reminderTasks>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    if (user?.role !== 'admin') return;
    setErr(null);
    try {
      const [o, l, t] = await Promise.all([
        api.notifications.overview(),
        api.notifications.deliveryLog({ limit: 40 }),
        api.notifications.reminderTasks({ limit: 80 }),
      ]);
      if (signal?.aborted) return;
      setOverview(o);
      setLog(l);
      setTasks(t);
    } catch (e) {
      if (signal?.aborted) return;
      setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll, user?.role]);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    const controller = new AbortController();
    const id = setInterval(() => {
      void loadAll(controller.signal);
    }, 20000);
    return () => { clearInterval(id); controller.abort(); };
  }, [loadAll, user?.role]);

  const clearLog = async () => {
    if (user?.role !== 'admin') return;
    if (!confirm('Clear delivery log? Time-based reminders can fire again for the same minute (after dedupe reset).')) return;
    setClearing(true);
    try {
      await api.notifications.clearQueue();
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Clear failed');
    } finally {
      setClearing(false);
    }
  };

  if (user?.role !== 'admin') {
    return (
      <div className="flex min-h-screen bg-[var(--background)] items-center justify-center px-6">
        <div className="text-center max-w-md">
          <h1 className="text-lg font-semibold text-mav-primary mb-2">Admin only</h1>
          <p className="text-sm text-mav-secondary">Notification delivery diagnostics and server-side settings are restricted to administrators.</p>
          <Link href={getWorkspaceUrl(currentWorkspace, user)} className="inline-block mt-4 text-sm text-[var(--primary)] font-medium">Back to tasks</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--background)]">
      <div className="w-full max-w-5xl mx-auto px-6 py-10">
        <div className="flex items-center justify-between gap-4 mb-8 flex-wrap">
          <div className="flex items-center gap-3">
            <Link
              href={getWorkspaceUrl(currentWorkspace, user)}
              className="flex items-center gap-2 text-mav-secondary hover:text-[var(--primary)] text-sm font-medium"
            >
              <ArrowLeft size={16} />
              Back to tasks
            </Link>
            <ChevronRight size={14} className="text-mav-tertiary opacity-60" />
            <h1 className="text-xl font-bold text-mav-primary flex items-center gap-2">
              <Bell size={22} className="text-[var(--primary)]" />
              Notifications center
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] text-mav-primary hover:bg-[var(--sidebar-hover)]"
            >
              <RefreshCw size={14} />
              Refresh
            </button>
            <Link
              href="/settings"
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-[var(--primary)] text-white hover:opacity-90"
            >
              Integration settings
            </Link>
          </div>
        </div>

        <p className="text-[13px] text-mav-tertiary mb-6 leading-relaxed">
          <strong className="text-mav-secondary">EN:</strong> Live view of the backend scheduler (node-schedule), browser SSE
          subscribers, webhook config, active reminder definitions, and delivery log.{' '}
          <strong className="text-mav-secondary">VI:</strong> Theo dõi tiến trình cron, kết nối realtime (SSE), webhook, nhắc việc
          đang cấu hình và lịch sử đã gửi.
        </p>

        {err && (
          <div className="mb-6 p-4 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 text-red-800 dark:text-red-300 text-sm flex items-start gap-2">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            {err}
          </div>
        )}

        {loading && !overview ? (
          <p className="text-mav-secondary text-sm">Loading…</p>
        ) : overview ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                <div className="flex items-center gap-2 text-mav-primary font-semibold text-sm mb-3">
                  <Server size={18} className="text-[var(--primary)]" />
                  Backend scheduler
                </div>
                <dl className="space-y-2 text-[12px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Timezone</dt>
                    <dd className="font-mono text-mav-primary">{overview.timezone}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Cron</dt>
                    <dd className="font-mono text-mav-primary">{overview.cronRule}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Job running</dt>
                    <dd className={overview.schedulerRunning ? 'text-green-600 font-semibold' : 'text-red-600'}>
                      {overview.schedulerRunning ? 'Yes' : 'No'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Next run (UTC ISO)</dt>
                    <dd className="font-mono text-mav-primary text-right break-all">
                      {overview.nextCronInvocation || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Last tick OK</dt>
                    <dd className="text-mav-primary text-right">
                      {overview.lastTickFinishedAt ? formatFireTime(new Date(overview.lastTickFinishedAt).getTime()) : '—'}
                    </dd>
                  </div>
                  {overview.lastTickError && (
                    <div className="pt-2 border-t border-[var(--border-color)] text-red-600 dark:text-red-400">
                      Last error: {overview.lastTickError}
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">VN wall minute</dt>
                    <dd className="font-mono">{overview.vnWallMinute}</dd>
                  </div>
                </dl>
              </div>

              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                <div className="flex items-center gap-2 text-mav-primary font-semibold text-sm mb-3">
                  <Radio size={18} className="text-[var(--primary)]" />
                  Channels & integration
                </div>
                <dl className="space-y-2 text-[12px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">SSE clients</dt>
                    <dd className="font-semibold text-mav-primary">{overview.sseConnectedClients}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">SSE endpoint</dt>
                    <dd className="font-mono text-[10px] text-mav-secondary break-all text-right">
                      {SSE_DISPLAY_ORIGIN}/api/notifications/stream
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Webhook</dt>
                    <dd className="text-mav-primary">
                      {overview.webhookConfigured ? overview.webhookUrlHost : 'Not set'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">HMAC secret</dt>
                    <dd>{overview.webhookSecretSet ? 'Set' : '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Max nag loops</dt>
                    <dd>{overview.maxNagLoops}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mav-tertiary">Delivery rows (DB)</dt>
                    <dd>{overview.deliveryLogRowCount}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
              <div className="flex items-center gap-2 text-mav-primary font-semibold text-sm mb-4">
                <Activity size={18} className="text-[var(--primary)]" />
                Active reminders (non-completed tasks)
              </div>
              <div className="flex flex-wrap gap-3 mb-2 text-[12px]">
                <span className="px-2 py-1 rounded-lg bg-[var(--sidebar-hover)]">
                  Tasks with JSON reminders: <strong>{overview.tasksWithReminderRows}</strong>
                </span>
                <span className="px-2 py-1 rounded-lg bg-[var(--sidebar-hover)]">
                  Active (non-dismissed): <strong>{overview.activeRemindersTotal}</strong>
                </span>
                {Object.entries(overview.remindersByType).map(([k, v]) => (
                  <span key={k} className="px-2 py-1 rounded-lg border border-[var(--border-color)]">
                    {k}: <strong>{v}</strong>
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-mav-tertiary">
                Location-based reminders run in the browser (GPS); they are not duplicated from this cron job output.
              </p>
            </div>

            {tasks && tasks.tasks.length > 0 && (
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl overflow-hidden shadow-sm">
                <div className="px-5 py-3 border-b border-[var(--border-color)] font-semibold text-sm text-mav-primary flex items-center gap-2">
                  <Clock size={16} className="text-[var(--primary)]" />
                  Reminder definitions by task (top {tasks.limit})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="bg-[var(--sidebar-hover)] text-left text-mav-secondary">
                        <th className="px-4 py-2 font-medium">Task</th>
                        <th className="px-4 py-2 font-medium">Status</th>
                        <th className="px-4 py-2 font-medium">Project / work_for</th>
                        <th className="px-4 py-2 font-medium">Reminders</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tasks.tasks.map((t) => (
                        <tr key={t.id} className="border-t border-[var(--border-color)]">
                          <td className="px-4 py-2 text-mav-primary font-medium max-w-[220px]">{t.title}</td>
                          <td className="px-4 py-2 text-mav-secondary">{t.status}</td>
                          <td className="px-4 py-2 text-mav-tertiary">{t.work_for || '—'}</td>
                          <td className="px-4 py-2">
                            <div className="flex flex-wrap gap-1">
                              {t.reminders.map((r) => (
                                <span
                                  key={`${t.id}-${r.index}`}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                    r.dismissed
                                      ? 'bg-gray-200/50 text-gray-500 line-through'
                                      : 'bg-[var(--primary-light)] text-[var(--primary)]'
                                  }`}
                                >
                                  {r.type}
                                  {r.dismissed ? '·off' : ''}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {log && (
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl overflow-hidden shadow-sm">
                <div className="px-5 py-3 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-mav-primary flex items-center gap-2">
                    <Webhook size={16} className="text-pink-500" />
                    Delivery log (newest first, limit {log.limit})
                  </div>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={() => void clearLog()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    <Trash2 size={12} />
                    Clear log
                  </button>
                </div>
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead className="sticky top-0 bg-[var(--sidebar-hover)] z-10">
                      <tr className="text-left text-mav-secondary">
                        <th className="px-3 py-2 font-medium">Time (VN display)</th>
                        <th className="px-3 py-2 font-medium">Task</th>
                        <th className="px-3 py-2 font-medium">Reminder id</th>
                        <th className="px-3 py-2 font-medium">Dedupe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {log.rows.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-mav-tertiary">
                            No deliveries logged yet.
                          </td>
                        </tr>
                      ) : (
                        log.rows.map((row) => (
                          <tr key={row.id} className="border-t border-[var(--border-color)]">
                            <td className="px-3 py-1.5 font-mono text-mav-primary whitespace-nowrap">
                              {formatFireTime(row.fired_at_ms)}
                            </td>
                            <td className="px-3 py-1.5 text-mav-primary max-w-[200px] truncate" title={row.task_title || ''}>
                              {row.task_title || row.task_id}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-mav-secondary">{row.reminder_id}</td>
                            <td className="px-3 py-1.5 font-mono text-[10px] text-mav-tertiary max-w-[180px] truncate" title={row.dedupe_key}>
                              {row.dedupe_key}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
