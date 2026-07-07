"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  Mail,
  RefreshCw,
  Server,
  Trash2,
  Webhook,
  Radio,
  XCircle,
} from 'lucide-react';
import { api, API_ORIGIN } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';

const SSE_DISPLAY_ORIGIN = API_ORIGIN || (typeof window !== 'undefined' ? window.location.origin : '');

type TabId = 'tasks' | 'overview' | 'email' | 'webhook' | 'log';

type NotifSettings = Awaited<ReturnType<typeof api.settings.notifications.get>>;
type DraftNotifSettings = Partial<NotifSettings> & {
  webhookSecret?: string;
  mailtrapToken?: string;
  smtpPass?: string;
};
type NotifSettingsPayload = Parameters<typeof api.settings.notifications.put>[0];
type Overview = Awaited<ReturnType<typeof api.notifications.overview>>;
type DeliveryLog = Awaited<ReturnType<typeof api.notifications.deliveryLog>>;
type ReminderTasks = Awaited<ReturnType<typeof api.notifications.reminderTasks>>;

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function formatTime(ms: number) {
  try {
    return new Date(ms).toLocaleString('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch { return String(ms); }
}

function StatusDot({ ok }: { ok: boolean }) {
  return (
    <span className={`inline-block w-2 h-2 rounded-full ${ok ? 'bg-green-500' : 'bg-gray-400'}`} />
  );
}

function Badge({ children, color }: { children: React.ReactNode; color: 'green' | 'red' | 'gray' | 'blue' | 'purple' }) {
  const cmap = {
    green: 'bg-green-500/10 text-green-500 border-green-500/20',
    red: 'bg-red-500/10 text-red-500 border-red-500/20',
    gray: 'bg-gray-500/10 text-gray-500 border-gray-500/20',
    blue: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    purple: 'bg-purple-500/10 text-purple-500 border-purple-500/20',
  };
  return (
    <span className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-medium border ${cmap[color]}`}>
      {children}
    </span>
  );
}

function PageContent() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const isAdmin = user?.role === 'admin';

  const [activeTab, setActiveTab] = useState<TabId>('tasks');

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<NotifSettings | null>(null);
  const [logRows, setLogRows] = useState<DeliveryLog['rows']>([]);
  const [tasks, setTasks] = useState<ReminderTasks['tasks']>([]);

  const [dirtySettings, setDirtySettings] = useState<DraftNotifSettings>({});
  const [saving, setSaving] = useState(false);

  const [testWebhookRes, setTestWebhookRes] = useState<string | null>(null);
  const [testEmailRes, setTestEmailRes] = useState<string | null>(null);

  const availableTabs = [
    { id: 'tasks', label: 'My Reminders', icon: <Bell size={15} /> },
    ...(isAdmin ? [
      { id: 'overview', label: 'System Overview', icon: <Activity size={15} /> },
      { id: 'email', label: 'Email Config', icon: <Mail size={15} /> },
      { id: 'webhook', label: 'Webhook', icon: <Webhook size={15} /> },
      { id: 'log', label: 'Delivery Log', icon: <Clock size={15} /> },
    ] as const : []),
  ];

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setErr(null);
    try {
      if (isAdmin) {
        const [o, s, l, t] = await Promise.all([
          api.notifications.overview(),
          api.settings.notifications.get(),
          api.notifications.deliveryLog({ limit: 50 }),
          api.notifications.reminderTasks({ limit: 100 }),
        ]);
        setOverview(o); setSettings(s); setLogRows(l.rows); setTasks(t.tasks);
      } else {
        const t = await api.notifications.reminderTasks({ limit: 100 });
        setTasks(t.tasks);
      }
    } catch (error: unknown) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setErr(getErrorMessage(error, 'Failed to load'));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAll]);

  const updateSetting = <K extends keyof DraftNotifSettings>(key: K, val: DraftNotifSettings[K]) => {
    setDirtySettings(p => ({ ...p, [key]: val }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true); setErr(null);
    try {
      const payload: NotifSettingsPayload = {};
      if ('webhookUrl' in dirtySettings) payload.webhookUrl = dirtySettings.webhookUrl;
      if ('webhookSecret' in dirtySettings) payload.webhookSecret = dirtySettings.webhookSecret;
      if ('maxNagLoops' in dirtySettings) payload.maxNagLoops = Number(dirtySettings.maxNagLoops);
      if ('emailEnabled' in dirtySettings) payload.email_enabled = dirtySettings.emailEnabled;
      if ('emailProvider' in dirtySettings) payload.email_provider = dirtySettings.emailProvider;
      if ('emailFromName' in dirtySettings) payload.email_from_name = dirtySettings.emailFromName;
      if ('emailFromAddress' in dirtySettings) payload.email_from_address = dirtySettings.emailFromAddress;
      if ('mailtrapToken' in dirtySettings) payload.mailtrap_token = dirtySettings.mailtrapToken;
      if ('mailtrapUseSandbox' in dirtySettings) payload.mailtrap_use_sandbox = dirtySettings.mailtrapUseSandbox;
      if ('mailtrapInboxId' in dirtySettings) payload.mailtrap_inbox_id = dirtySettings.mailtrapInboxId;
      if ('smtpHost' in dirtySettings) payload.smtp_host = dirtySettings.smtpHost;
      if ('smtpPort' in dirtySettings) payload.smtp_port = dirtySettings.smtpPort;
      if ('smtpUser' in dirtySettings) payload.smtp_user = dirtySettings.smtpUser;
      if ('smtpPass' in dirtySettings) payload.smtp_pass = dirtySettings.smtpPass;

      const s = await api.settings.notifications.put(payload);
      setSettings(s);
      setDirtySettings({});
      void loadAll();
    } catch (error: unknown) {
      setErr(getErrorMessage(error, 'Save failed'));
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    if (!isAdmin) return;
    try {
      setTestWebhookRes('Testing...');
      await api.notifications.testWebhook();
      setTestWebhookRes('✓ Test event dispatched to webhook queue');
    } catch (e: unknown) { setTestWebhookRes('✗ ' + getErrorMessage(e, 'Failed')); }
  };

  const handleTestEmail = async () => {
    if (!isAdmin) return;
    try {
      setTestEmailRes('Sending test email...');
      const res = await api.profileSettings.testEmail();
      setTestEmailRes(`✓ Test email queued to ${res.to}`);
    } catch (e: unknown) { setTestEmailRes('✗ ' + getErrorMessage(e, 'Failed')); }
  };

  const handleClearLog = async () => {
    if (!isAdmin || !confirm('Clear entire delivery log queue?')) return;
    try {
      await api.notifications.clearQueue();
      void loadAll();
    } catch (e: unknown) { alert(getErrorMessage(e, 'Clear failed')); }
  };

  return (
    <div className="flex min-h-screen bg-[var(--background)]">
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
          <div className="flex items-center gap-3">
            <Link href={getWorkspaceUrl(currentWorkspace)} className="flex items-center gap-1.5 text-mav-secondary hover:text-[var(--primary)] text-sm font-medium">
              <ArrowLeft size={15} /> Back
            </Link>
            <ChevronRight size={13} className="text-mav-tertiary" />
            <h1 className="text-xl font-bold text-mav-primary flex items-center gap-2">
              <Bell size={20} className="text-[var(--primary)]" />
              Notifications
            </h1>
          </div>
          <button onClick={() => void loadAll()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] text-mav-primary hover:bg-[var(--sidebar-hover)]">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {isAdmin && overview && (
          <div className="flex flex-wrap gap-2 mb-5">
            <Badge color={overview.schedulerRunning ? 'green' : 'red'}>
              <StatusDot ok={overview.schedulerRunning} />
              <span className="ml-1.5">Scheduler {overview.schedulerRunning ? 'running' : 'stopped'}</span>
            </Badge>
            <Badge color="blue">
              <Radio size={10} className="mr-1" />
              {overview.sseConnectedClients} SSE client{overview.sseConnectedClients !== 1 ? 's' : ''}
            </Badge>
          </div>
        )}

        <div className="flex border-b border-[var(--border-color)] mb-6 overflow-x-auto no-scrollbar">
          {availableTabs.map(t => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as TabId)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'border-[var(--primary)] text-[var(--primary)] bg-[var(--sidebar-hover)]'
                  : 'border-transparent text-mav-secondary hover:text-mav-primary hover:border-[var(--border-color)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {err && (
          <div className="mb-6 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-red-500 flex items-start gap-3">
            <XCircle size={18} className="mt-0.5 shrink-0" />
            <div className="text-sm">{err}</div>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-12"><div className="w-8 h-8 rounded-full border-2 border-[var(--border-color)] border-t-[var(--primary)] animate-spin" /></div>
        ) : (
          <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl shadow-sm text-mav-primary overflow-hidden relative">

            {activeTab === 'tasks' && (
              <div className="p-6">
                <div className="flex items-center justify-between mb-4">
                   <h2 className="text-base font-bold flex items-center gap-2">
                     <Bell size={18} className="text-mav-tertiary" /> Active Reminders ({tasks.length})
                   </h2>
                </div>
                {tasks.length === 0 ? (
                  <div className="text-sm text-mav-tertiary py-8 text-center italic">No pending reminders attached to active tasks.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border-color)] bg-[var(--sidebar-hover)]">
                          <th className="py-2 px-3 font-semibold text-mav-secondary">Task Title</th>
                          <th className="py-2 px-3 font-semibold text-mav-secondary">Work For</th>
                          <th className="py-2 px-3 font-semibold text-mav-secondary">Reminders Attached</th>
                          <th className="py-2 px-3 font-semibold text-mav-secondary">Last Updated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tasks.map(t => (
                          <tr key={t.id} className="border-b border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]/50 transition-colors">
                            <td className="py-3 px-3 font-medium">{t.title}</td>
                            <td className="py-3 px-3 text-mav-secondary">{t.work_for || '-'}</td>
                            <td className="py-3 px-3">
                              <div className="flex gap-1 flex-wrap">
                                {t.reminders.map((r, i) => (
                                  <span key={i} className={`px-1.5 py-0.5 text-[11px] rounded-md ${r.dismissed ? 'bg-gray-500/20 text-gray-500 line-through' : 'bg-[var(--primary)]/10 text-[var(--primary)] font-medium'}`}>
                                    {r.type} {r.dismissed ? '(dismissed)' : ''}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-xs text-mav-tertiary">{new Date(t.updated_at).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {isAdmin && settings && overview && activeTab === 'overview' && (
              <div className="p-6">
                <h2 className="text-base font-bold flex items-center gap-2 mb-6">
                  <Activity size={18} className="text-[var(--primary)]" /> System Overview
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-4 gap-4">
                  <div className="bg-[var(--background)] rounded-lg p-4 border border-[var(--border-color)]">
                    <h3 className="text-xs font-semibold text-mav-secondary uppercase tracking-wider mb-3 flex items-center gap-1.5"><Server size={14} /> Times & Schedule</h3>
                    <ul className="space-y-3 text-sm">
                      <li className="flex justify-between items-center"><span className="text-mav-tertiary">Server Time:</span> <span className="font-mono">{overview.serverTime}</span></li>
                      <li className="flex justify-between items-center"><span className="text-mav-tertiary">Cron VN:</span> <span className="font-mono">{overview.vnWallMinute}</span></li>
                      <li className="flex justify-between items-center"><span className="text-mav-tertiary">Time Zone:</span> <span>{overview.timezone}</span></li>
                    </ul>
                  </div>
                  <div className="bg-[var(--background)] rounded-lg p-4 border border-[var(--border-color)]">
                    <h3 className="text-xs font-semibold text-mav-secondary uppercase tracking-wider mb-3 flex items-center gap-1.5"><Activity size={14} /> Health</h3>
                    <ul className="space-y-3 text-sm">
                      <li className="flex justify-between items-center">
                        <span className="text-mav-tertiary">Running:</span>
                        {overview.schedulerRunning ? <span className="text-green-500 font-semibold flex items-center gap-1"><CheckCircle2 size={14} /> Yes</span> : <span className="text-red-500 font-semibold flex items-center gap-1"><XCircle size={14} /> No</span>}
                      </li>
                      <li className="flex justify-between items-center"><span className="text-mav-tertiary">Next Tick:</span> <span className="font-mono text-xs">{overview.nextCronInvocation ? formatTime(new Date(overview.nextCronInvocation).getTime()) : '-'}</span></li>
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {isAdmin && settings && overview && activeTab === 'email' && (
              <form onSubmit={handleSave} className="p-6">
                <div className="flex items-center justify-between mb-6 border-b border-[var(--border-color)] pb-4">
                  <h2 className="text-base font-bold flex items-center gap-2">
                    <Mail size={18} className="text-[var(--primary)]" /> Email Delivery Configuration
                  </h2>
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={handleTestEmail} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 transition-colors">Send Test Email</button>
                    <button type="submit" disabled={saving || Object.keys(dirtySettings).length === 0} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors">{saving ? 'Saving...' : 'Save Changes'}</button>
                  </div>
                </div>
                <div className="space-y-6 max-w-none xl:max-w-4xl">
                  {/* Email Settings Fields */ }
                  <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--background)]">
                    <label className="flex items-center gap-3 mb-4 cursor-pointer">
                      <input type="checkbox" className="form-checkbox text-[var(--primary)] rounded border-[var(--border-color)] focus:ring-[var(--primary)] focus:ring-offset-0 bg-[var(--card-bg-solid)]"
                        checked={'emailEnabled' in dirtySettings ? dirtySettings.emailEnabled : settings.emailEnabled}
                        onChange={e => updateSetting('emailEnabled', e.target.checked)} />
                      <div>
                        <span className="font-semibold block">Enable Email Delivery</span>
                      </div>
                    </label>
                  </div>
                  {('emailEnabled' in dirtySettings ? dirtySettings.emailEnabled : settings.emailEnabled) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-mav-secondary mb-1">Provider</label>
                        <select className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                          value={'emailProvider' in dirtySettings ? dirtySettings.emailProvider : settings.emailProvider}
                          onChange={e => updateSetting('emailProvider', e.target.value as NotifSettings['emailProvider'])}>
                          <option value="mailtrap">Mailtrap</option>
                          <option value="smtp">SMTP</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-mav-secondary mb-1">From Name</label>
                        <input type="text" placeholder="MaverNote" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                          value={'emailFromName' in dirtySettings ? dirtySettings.emailFromName : settings.emailFromName}
                          onChange={e => updateSetting('emailFromName', e.target.value)} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-mav-secondary mb-1">From Address</label>
                        <input type="email" placeholder="e.g. no-reply@your-domain.com" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                          value={'emailFromAddress' in dirtySettings ? dirtySettings.emailFromAddress : settings.emailFromAddress}
                          onChange={e => updateSetting('emailFromAddress', e.target.value)} />
                      </div>
                      {('emailProvider' in dirtySettings ? dirtySettings.emailProvider : settings.emailProvider) === 'mailtrap' && (
                        <>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-mav-secondary mb-1">Mailtrap API Token</label>
                            <input type="password" placeholder={settings.mailtrapTokenSet ? 'Token saved - enter a new one to replace' : 'Paste Mailtrap API token'} className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                              value={'mailtrapToken' in dirtySettings ? String(dirtySettings.mailtrapToken ?? '') : ''}
                              onChange={e => updateSetting('mailtrapToken', e.target.value)} />
                          </div>
                          <div className="sm:col-span-2 rounded-lg border border-[var(--border-color)] bg-[var(--background)] p-3">
                            <label className="flex items-center gap-3 cursor-pointer">
                              <input type="checkbox" className="form-checkbox text-[var(--primary)] rounded border-[var(--border-color)] focus:ring-[var(--primary)] focus:ring-offset-0 bg-[var(--card-bg-solid)]"
                                checked={'mailtrapUseSandbox' in dirtySettings ? Boolean(dirtySettings.mailtrapUseSandbox) : settings.mailtrapUseSandbox}
                                onChange={e => updateSetting('mailtrapUseSandbox', e.target.checked)} />
                              <span className="text-sm font-semibold">Use Mailtrap Sandbox</span>
                            </label>
                            <p className="text-xs text-mav-tertiary mt-2">Sandbox captures emails in Mailtrap instead of delivering them to real recipients.</p>
                          </div>
                          {('mailtrapUseSandbox' in dirtySettings ? dirtySettings.mailtrapUseSandbox : settings.mailtrapUseSandbox) && (
                            <div className="sm:col-span-2">
                              <label className="block text-xs font-semibold text-mav-secondary mb-1">Sandbox Inbox ID</label>
                              <input type="text" inputMode="numeric" placeholder="e.g. 2564102" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                                value={'mailtrapInboxId' in dirtySettings ? dirtySettings.mailtrapInboxId : settings.mailtrapInboxId}
                                onChange={e => updateSetting('mailtrapInboxId', e.target.value)} />
                            </div>
                          )}
                        </>
                      )}
                      {('emailProvider' in dirtySettings ? dirtySettings.emailProvider : settings.emailProvider) === 'smtp' && (
                        <>
                          <div>
                            <label className="block text-xs font-semibold text-mav-secondary mb-1">SMTP Host</label>
                            <input type="text" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                              value={'smtpHost' in dirtySettings ? dirtySettings.smtpHost : settings.smtpHost}
                              onChange={e => updateSetting('smtpHost', e.target.value)} />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-mav-secondary mb-1">SMTP Port</label>
                            <input type="text" inputMode="numeric" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                              value={'smtpPort' in dirtySettings ? dirtySettings.smtpPort : settings.smtpPort}
                              onChange={e => updateSetting('smtpPort', e.target.value)} />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-mav-secondary mb-1">SMTP User</label>
                            <input type="text" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                              value={'smtpUser' in dirtySettings ? dirtySettings.smtpUser : settings.smtpUser}
                              onChange={e => updateSetting('smtpUser', e.target.value)} />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-mav-secondary mb-1">SMTP Password</label>
                            <input type="password" placeholder={settings.smtpPassSet ? 'Password saved - enter a new one to replace' : ''} className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                              value={'smtpPass' in dirtySettings ? String(dirtySettings.smtpPass ?? '') : ''}
                              onChange={e => updateSetting('smtpPass', e.target.value)} />
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </form>
            )}

            {isAdmin && settings && overview && activeTab === 'webhook' && (
              <form onSubmit={handleSave} className="p-6">
                <div className="flex items-center justify-between mb-6 border-b border-[var(--border-color)] pb-4">
                  <h2 className="text-base font-bold flex items-center gap-2">
                    <Webhook size={18} className="text-[var(--primary)]" /> External Webhook
                  </h2>
                  <div className="flex items-center gap-3">
                    <button type="submit" disabled={saving || Object.keys(dirtySettings).length === 0} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors">{saving ? 'Saving...' : 'Save Changes'}</button>
                  </div>
                </div>
                <div className="max-w-none xl:max-w-4xl space-y-5">
                  <div>
                    <label className="block text-xs font-semibold text-mav-secondary mb-1">Target URL</label>
                    <input type="url" placeholder="https://api.yourserver.com/hooks/maver" className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                      value={'webhookUrl' in dirtySettings ? dirtySettings.webhookUrl : settings.webhookUrl}
                      onChange={e => updateSetting('webhookUrl', e.target.value)} />
                  </div>
                </div>
              </form>
            )}

            {isAdmin && overview && activeTab === 'log' && (
              <div className="p-6">
                <div className="flex items-center justify-between mb-4">
                   <h2 className="text-base font-bold flex items-center gap-2">
                     <Clock size={18} className="text-mav-tertiary" /> Delivery Event Log
                   </h2>
                </div>
                <div className="overflow-x-auto max-h-[500px] no-scrollbar">
                  <table className="w-full text-left text-sm relative">
                    <thead className="sticky top-0 z-10 bg-[var(--card-bg-solid)] shadow-[0_1px_0_var(--border-color)]">
                      <tr className="bg-[var(--sidebar-hover)]">
                        <th className="py-2.5 px-3 font-semibold text-mav-secondary">Task Ext ID</th>
                        <th className="py-2.5 px-3 font-semibold text-mav-secondary">Fired At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logRows.map(r => (
                        <tr key={r.id} className="border-b border-[var(--border-color)]">
                          <td className="py-3 px-3 font-mono text-[11px] truncate max-w-[120px] text-mav-tertiary" title={r.task_id}>{r.task_id}</td>
                          <td className="py-3 px-3 text-xs">{formatTime(Number(r.fired_at_ms))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <AuthGuard>
      <PageContent />
    </AuthGuard>
  );
}
