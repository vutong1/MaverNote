import sys

content = r"""'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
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

type TabId = 'overview' | 'email' | 'webhook' | 'log' | 'tasks';

type NotifSettings = Awaited<ReturnType<typeof api.settings.notifications.get>>;
type Overview = Awaited<ReturnType<typeof api.notifications.overview>>;
type DeliveryLog = Awaited<ReturnType<typeof api.notifications.deliveryLog>>;
type ReminderTasks = Awaited<ReturnType<typeof api.notifications.reminderTasks>>;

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

function Badge({ children, color = 'gray' }: { children: React.ReactNode; color?: 'green' | 'red' | 'yellow' | 'blue' | 'purple' | 'gray' }) {
  const cls: Record<string, string> = {
    green: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
    red: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    yellow: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400',
    blue: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
    purple: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
    gray: 'bg-[var(--sidebar-hover)] text-mav-secondary',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${cls[color]}`}>
      {children}
    </span>
  );
}

export default function NotificationsAdminPage() {
  return <AuthGuard><NotificationsInner /></AuthGuard>;
}

function NotificationsInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const [tab, setTab] = useState<TabId>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<NotifSettings | null>(null);
  const [log, setLog] = useState<DeliveryLog | null>(null);
  const [tasks, setTasks] = useState<ReminderTasks | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin';

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    if (!isAdmin) return;
    setErr(null);
    try {
      const [o, s, l, t] = await Promise.all([
        api.notifications.overview(),
        api.settings.notifications.get(),
        api.notifications.deliveryLog({ limit: 50 }),
        api.notifications.reminderTasks({ limit: 100 }),
      ]);
      if (signal?.aborted) return;
      setOverview(o);
      setSettings(s);
      setLog(l);
      setTasks(t);
    } catch (e) {
      if (signal?.aborted) return;
      setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAll, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const ctrl = new AbortController();
    const id = setInterval(() => void loadAll(ctrl.signal), 20000);
    return () => { clearInterval(id); ctrl.abort(); };
  }, [loadAll, isAdmin]);

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen bg-[var(--background)] items-center justify-center px-6">
        <div className="text-center max-w-md">
          <Bell size={40} className="mx-auto mb-4 text-mav-tertiary" />
          <h1 className="text-lg font-semibold text-mav-primary mb-2">Admin only</h1>
          <p className="text-sm text-mav-secondary">Notification settings are restricted to administrators.</p>
          <Link href={getWorkspaceUrl(currentWorkspace)} className="inline-block mt-4 text-sm text-[var(--primary)] font-medium">Back to tasks</Link>
        </div>
      </div>
    );
  }

  const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <Activity size={15} /> },
    { id: 'email', label: 'Email', icon: <Mail size={15} /> },
    { id: 'webhook', label: 'Webhook', icon: <Webhook size={15} /> },
    { id: 'log', label: 'Delivery Log', icon: <Clock size={15} /> },
    { id: 'tasks', label: 'Reminders', icon: <Bell size={15} /> },
  ];

  return (
    <div className="flex min-h-screen bg-[var(--background)]">
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
          <div className="flex items-center gap-3">
            <Link href={getWorkspaceUrl(currentWorkspace)} className="flex items-center gap-1.5 text-mav-secondary hover:text-[var(--primary)] text-sm font-medium">
              <ArrowLeft size={15} /> Back
            </Link>
            <ChevronRight size={13} className="text-mav-tertiary" />
            <h1 className="text-xl font-bold text-mav-primary flex items-center gap-2">
              <Bell size={20} className="text-[var(--primary)]" />
              Notification Center
            </h1>
          </div>
          <button onClick={() => void loadAll()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] text-mav-primary hover:bg-[var(--sidebar-hover)]">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {overview && (
          <div className="flex flex-wrap gap-2 mb-5">
            <Badge color={overview.schedulerRunning ? 'green' : 'red'}>
              <StatusDot ok={overview.schedulerRunning} />
              <span className="ml-1.5">Scheduler {overview.schedulerRunning ? 'running' : 'stopped'}</span>
            </Badge>
            <Badge color="blue">
              <Radio size={10} className="mr-1" />
              {overview.sseConnectedClients} SSE client{overview.sseConnectedClients !== 1 ? 's' : ''}
            </Badge>
            <Badge color={overview.emailProviderReady ? 'green' : 'gray'}>
              <Mail size={10} className="mr-1" />
              Email {overview.emailProviderReady ? 'ready' : overview.emailEnabled ? 'misconfigured' : 'disabled'}
            </Badge>
            <Badge color={overview.webhookConfigured ? 'purple' : 'gray'}>
              <Webhook size={10} className="mr-1" />
              Webhook {overview.webhookConfigured ? overview.webhookUrlHost : 'not set'}
            </Badge>
            {overview.lastTickError && (
              <Badge color="red"><AlertTriangle size={10} className="mr-1" /> Tick error</Badge>
            )}
          </div>
        )}

        {err && (
          <div className="mb-5 p-3 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-300 text-sm flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" /> {err}
          </div>
        )}

        <div className="flex gap-1 mb-6 border-b border-[var(--border-color)] overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                tab === t.id
                  ? 'border-[var(--primary)] text-[var(--primary)]'
                  : 'border-transparent text-mav-secondary hover:text-mav-primary hover:border-[var(--border-color)]'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        {loading && !overview ? (
          <div className="flex items-center gap-2 text-mav-secondary text-sm py-8 justify-center">
            <RefreshCw size={16} className="animate-spin" /> Loading\u2026
          </div>
        ) : (
          <>
            {tab === 'overview' && overview && <OverviewTab overview={overview} />}
            {tab === 'email' && settings && <EmailTab settings={settings} onSaved={(s) => setSettings(s)} />}
            {tab === 'webhook' && settings && <WebhookTab settings={settings} onSaved={(s) => setSettings(s)} />}
            {tab === 'log' && log && <LogTab log={log} onClear={() => void loadAll()} />}
            {tab === 'tasks' && tasks && <TasksTab tasks={tasks} />}
          </>
        )}
      </div>
    </div>
  );
}

function OverviewTab({ overview }: { overview: Overview }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card title="Backend Scheduler" icon={<Server size={16} className="text-[var(--primary)]" />}>
          <Dl>
            <Dd label="Timezone">{overview.timezone}</Dd>
            <Dd label="Cron">{overview.cronRule}</Dd>
            <Dd label="Running">{overview.schedulerRunning ? <span className="text-green-600 font-semibold">Yes</span> : <span className="text-red-500">No</span>}</Dd>
            <Dd label="Next run">{overview.nextCronInvocation ?? '\u2014'}</Dd>
            <Dd label="Last tick OK">{overview.lastTickFinishedAt ? formatTime(new Date(overview.lastTickFinishedAt).getTime()) : '\u2014'}</Dd>
            {overview.lastTickError && <Dd label="Last error"><span className="text-red-500">{overview.lastTickError}</span></Dd>}
            <Dd label="VN wall minute">{overview.vnWallMinute}</Dd>
          </Dl>
        </Card>
        <Card title="Channels" icon={<Radio size={16} className="text-[var(--primary)]" />}>
          <Dl>
            <Dd label="SSE clients">{overview.sseConnectedClients}</Dd>
            <Dd label="SSE endpoint"><span className="font-mono text-[10px] break-all">{SSE_DISPLAY_ORIGIN}/api/notifications/stream</span></Dd>
            <Dd label="Email">
              {overview.emailProviderReady
                ? <span className="text-green-600 font-semibold">{overview.emailProvider} ready</span>
                : overview.emailEnabled
                  ? <span className="text-yellow-600">Enabled but misconfigured</span>
                  : <span className="text-mav-tertiary">Disabled</span>}
            </Dd>
            <Dd label="Webhook">{overview.webhookConfigured ? overview.webhookUrlHost : 'Not set'}</Dd>
            <Dd label="Max nag loops">{overview.maxNagLoops}</Dd>
            <Dd label="Delivery rows">{overview.deliveryLogRowCount}</Dd>
          </Dl>
        </Card>
      </div>
      <Card title="Active Reminders" icon={<Activity size={16} className="text-[var(--primary)]" />}>
        <div className="flex flex-wrap gap-2 text-[12px] mb-2">
          <span className="px-2 py-1 rounded-lg bg-[var(--sidebar-hover)]">Tasks with reminders: <strong>{overview.tasksWithReminderRows}</strong></span>
          <span className="px-2 py-1 rounded-lg bg-[var(--sidebar-hover)]">Active: <strong>{overview.activeRemindersTotal}</strong></span>
          {Object.entries(overview.remindersByType).map(([k, v]) => (
            <span key={k} className="px-2 py-1 rounded-lg border border-[var(--border-color)]">{k}: <strong>{v}</strong></span>
          ))}
        </div>
        <p className="text-[11px] text-mav-tertiary">Location reminders run client-side and are not counted here.</p>
      </Card>
    </div>
  );
}

function EmailTab({ settings, onSaved }: { settings: NotifSettings; onSaved: (s: NotifSettings) => void }) {
  const [enabled, setEnabled] = useState(settings.emailEnabled);
  const [provider, setProvider] = useState<'mailtrap' | 'smtp'>(settings.emailProvider);
  const [fromName, setFromName] = useState(settings.emailFromName);
  const [fromAddress, setFromAddress] = useState(settings.emailFromAddress);
  const [mailtrapToken, setMailtrapToken] = useState('');
  const [smtpHost, setSmtpHost] = useState(settings.smtpHost);
  const [smtpPort, setSmtpPort] = useState(settings.smtpPort || '587');
  const [smtpUser, setSmtpUser] = useState(settings.smtpUser);
  const [smtpPass, setSmtpPass] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [showSmtpPass, setShowSmtpPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const body: Parameters<typeof api.settings.notifications.put>[0] = {
        email_enabled: enabled,
        email_provider: provider,
        email_from_name: fromName,
        email_from_address: fromAddress,
      };
      if (mailtrapToken.trim()) body.mailtrap_token = mailtrapToken.trim();
      if (provider === 'smtp') {
        body.smtp_host = smtpHost;
        body.smtp_port = smtpPort;
        body.smtp_user = smtpUser;
        if (smtpPass.trim()) body.smtp_pass = smtpPass.trim();
      }
      const s = await api.settings.notifications.put(body);
      onSaved(s);
      setMailtrapToken('');
      setSmtpPass('');
      setMsg({ text: 'Email settings saved.', ok: true });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Save failed', ok: false });
    } finally {
      setSaving(false);
    }
  };

  const testEmail = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const r = await api.profileSettings.testEmail();
      setMsg({ text: `Test email sent to ${r.to}`, ok: true });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Test failed', ok: false });
    } finally {
      setTesting(false);
    }
  };

  const providerReady = enabled && (
    provider === 'mailtrap'
      ? (settings.mailtrapTokenSet || mailtrapToken.trim().length > 0)
      : Boolean((settings.smtpHost || smtpHost) && (settings.smtpUser || smtpUser) && (settings.smtpPassSet || smtpPass.trim().length > 0))
  );

  return (
    <div className="space-y-5">
      <Card title="Email Notifications" icon={<Mail size={16} className="text-[var(--primary)]" />}>
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <p className="text-sm font-medium text-mav-primary">Enable email delivery</p>
            <p className="text-xs text-mav-tertiary mt-0.5">Password resets, workspace invites, account approvals, task reminders, and admin alerts.</p>
          </div>
          <button onClick={() => setEnabled((v) => !v)} className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${enabled ? 'bg-[var(--primary)]' : 'bg-gray-300 dark:bg-gray-600'}`} role="switch" aria-checked={enabled}>
            <span className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-lg transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>
        <div className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg ${!enabled ? 'bg-gray-50 dark:bg-gray-900/20 text-mav-tertiary' : providerReady ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400' : 'bg-yellow-50 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-400'}`}>
          {!enabled ? <><XCircle size={14} /> Email disabled</> : providerReady ? <><CheckCircle2 size={14} /> Provider configured and ready</> : <><AlertTriangle size={14} /> Provider not fully configured</>}
        </div>
      </Card>

      <Card title="Provider" icon={<Server size={16} className="text-blue-500" />}>
        <p className="text-xs text-mav-tertiary mb-3">Choose the email delivery provider.</p>
        <div className="grid grid-cols-2 gap-3 mb-4">
          {(['mailtrap', 'smtp'] as const).map((p) => (
            <button key={p} onClick={() => setProvider(p)} className={`flex flex-col items-start gap-1 px-4 py-3 rounded-xl border-2 text-left transition-all ${provider === p ? 'border-[var(--primary)] bg-[var(--primary-light)]' : 'border-[var(--border-color)] hover:border-[var(--primary)]/50 bg-[var(--card-bg-solid)]'}`}>
              <span className="font-semibold text-sm text-mav-primary">{p === 'mailtrap' ? 'Mailtrap' : 'SMTP'}</span>
              <span className="text-[11px] text-mav-tertiary">{p === 'mailtrap' ? 'Mailtrap Sending API (recommended)' : 'Custom SMTP server'}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <Field label="From Name"><input value={fromName} onChange={(e) => setFromName(e.target.value)} className={inputCls} placeholder="MaverNote" /></Field>
          <Field label="From Address"><input value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} className={inputCls} placeholder="hello@yourdomain.com" type="email" /></Field>
        </div>
        {provider === 'mailtrap' && (
          <Field label={`Mailtrap API Token${settings.mailtrapTokenSet ? ' (already saved \u2014 enter new to replace)' : ''}`}>
            <div className="relative">
              <input value={mailtrapToken} onChange={(e) => setMailtrapToken(e.target.value)} type={showToken ? 'text' : 'password'} className={inputCls + ' pr-10'} placeholder={settings.mailtrapTokenSet ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022 (saved)' : 'Paste API token\u2026'} />
              <button type="button" onClick={() => setShowToken((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-mav-tertiary hover:text-mav-primary">{showToken ? <EyeOff size={15} /> : <Eye size={15} />}</button>
            </div>
            <p className="text-[11px] text-mav-tertiary mt-1">Get from <a href="https://mailtrap.io" target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--primary)]">mailtrap.io</a> \u2192 Sending \u2192 API Tokens</p>
          </Field>
        )}
        {provider === 'smtp' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2"><Field label="SMTP Host"><input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} className={inputCls} placeholder="smtp.provider.com" /></Field></div>
              <Field label="Port"><input value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} className={inputCls} placeholder="587" type="number" /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Username"><input value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} className={inputCls} placeholder="user@provider.com" /></Field>
              <Field label={`Password${settings.smtpPassSet ? ' (saved \u2014 enter new to replace)' : ''}`}>
                <div className="relative">
                  <input value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} type={showSmtpPass ? 'text' : 'password'} className={inputCls + ' pr-10'} placeholder={settings.smtpPassSet ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022 (saved)' : 'Password\u2026'} />
                  <button type="button" onClick={() => setShowSmtpPass((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-mav-tertiary hover:text-mav-primary">{showSmtpPass ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                </div>
              </Field>
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 mt-5 flex-wrap">
          <button onClick={save} disabled={saving} className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--primary)] text-white hover:opacity-90 disabled:opacity-50">{saving ? 'Saving\u2026' : 'Save Email Settings'}</button>
          <button onClick={testEmail} disabled={testing || !providerReady} className="px-4 py-2 text-sm font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] text-mav-primary hover:bg-[var(--sidebar-hover)] disabled:opacity-40">{testing ? 'Sending\u2026' : 'Send Test Email'}</button>
        </div>
        {msg && <div className={`mt-3 flex items-center gap-2 text-sm p-3 rounded-lg ${msg.ok ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400' : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300'}`}>{msg.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {msg.text}</div>}
      </Card>

      <Card title="Email Triggers" icon={<Bell size={16} className="text-purple-500" />}>
        <p className="text-xs text-mav-tertiary mb-3">These events fire emails automatically when enabled:</p>
        <ul className="space-y-2">
          {[
            { label: 'Password Reset', desc: 'User requests a reset link' },
            { label: 'Workspace Invite', desc: 'Invite sent to member / admin / viewer' },
            { label: 'Account Approved', desc: 'Admin approves a pending account' },
            { label: 'New User Alert (admins)', desc: 'Notify admins of new registration needing review' },
            { label: 'Task Deadline Reminder', desc: 'Reminder fires \u2014 emails assigned users who have a notification email set' },
          ].map((item) => (
            <li key={item.label} className="flex items-start gap-2 text-[12px]">
              <CheckCircle2 size={13} className="shrink-0 mt-0.5 text-green-500" />
              <span><strong className="text-mav-primary">{item.label}</strong><span className="text-mav-tertiary"> \u2014 {item.desc}</span></span>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-mav-tertiary mt-3 border-t border-[var(--border-color)] pt-3">
          Task reminder emails go to users with a <strong>Notification Email</strong> set in <strong>Settings \u2192 Profile</strong> who are assigned to the task.
        </p>
      </Card>
    </div>
  );
}

function WebhookTab({ settings, onSaved }: { settings: NotifSettings; onSaved: (s: NotifSettings) => void }) {
  const [webhookUrl, setWebhookUrl] = useState(settings.webhookUrl || '');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [maxNagLoops, setMaxNagLoops] = useState(settings.maxNagLoops ?? 10);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const body: Parameters<typeof api.settings.notifications.put>[0] = { webhookUrl, maxNagLoops };
      if (webhookSecret.trim()) body.webhookSecret = webhookSecret.trim();
      const s = await api.settings.notifications.put(body);
      onSaved(s);
      setWebhookSecret('');
      setMsg({ text: 'Webhook settings saved.', ok: true });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Save failed', ok: false });
    } finally {
      setSaving(false);
    }
  };

  const testWebhook = async () => {
    setTesting(true);
    setMsg(null);
    try {
      await api.notifications.testWebhook();
      setMsg({ text: 'Test request sent \u2014 check your endpoint logs.', ok: true });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Test failed', ok: false });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card title="Webhook Configuration" icon={<Webhook size={16} className="text-pink-500" />}>
        <p className="text-xs text-mav-tertiary mb-4">POST a JSON payload to this URL whenever a reminder fires.</p>
        <div className="space-y-3">
          <Field label="Webhook URL"><input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} className={inputCls} placeholder="https://hooks.example.com/\u2026" type="url" /></Field>
          <Field label={`HMAC Secret ${settings.webhookSecretSet ? '(already set)' : '(optional)'}`}><input value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} className={inputCls} placeholder={settings.webhookSecretSet ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022 (saved)' : 'Optional signing secret'} type="password" /></Field>
          <Field label="Max Nagging Loops (1\u2013100)">
            <input value={maxNagLoops} onChange={(e) => setMaxNagLoops(Number(e.target.value))} className={inputCls} type="number" min={1} max={100} />
            <p className="text-[11px] text-mav-tertiary mt-1">Max times a nagging reminder fires before silence.</p>
          </Field>
        </div>
        <div className="flex items-center gap-3 mt-4 flex-wrap">
          <button onClick={save} disabled={saving} className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--primary)] text-white hover:opacity-90 disabled:opacity-50">{saving ? 'Saving\u2026' : 'Save'}</button>
          {settings.webhookUrl && <button onClick={testWebhook} disabled={testing} className="px-4 py-2 text-sm font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] text-mav-primary hover:bg-[var(--sidebar-hover)] disabled:opacity-40">{testing ? 'Sending\u2026' : 'Test Webhook'}</button>}
        </div>
        {msg && <div className={`mt-3 flex items-center gap-2 text-sm p-3 rounded-lg ${msg.ok ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400' : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300'}`}>{msg.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {msg.text}</div>}
      </Card>
      <Card title="Payload Schema" icon={<Server size={16} className="text-mav-tertiary" />}>
        <pre className="text-[11px] bg-[var(--sidebar-hover)] rounded-lg p-3 overflow-x-auto text-mav-primary font-mono leading-relaxed">{`{
  "event": "reminder",
  "timestamp": "2026-04-21T10:00:00.000Z",
  "task": { "id": "...", "title": "My Task", ... },
  "reminder": { ... }
}`}</pre>
        <p className="text-[11px] text-mav-tertiary mt-2">HMAC-SHA256 in <code className="font-mono">X-Maver-Signature</code> when secret is set.</p>
      </Card>
    </div>
  );
}

function LogTab({ log, onClear }: { log: DeliveryLog; onClear: () => void }) {
  const [clearing, setClearing] = useState(false);
  const clearLog = async () => {
    if (!confirm('Clear delivery log? Time-based reminders can fire again for the same minute after this.')) return;
    setClearing(true);
    try { await api.notifications.clearQueue(); onClear(); } finally { setClearing(false); }
  };
  return (
    <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl overflow-hidden shadow-sm">
      <div className="px-5 py-3 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-sm text-mav-primary flex items-center gap-2"><Clock size={15} className="text-[var(--primary)]" /> Delivery Log (limit {log.limit})</div>
        <button disabled={clearing} onClick={clearLog} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"><Trash2 size={12} /> Clear log</button>
      </div>
      <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-[var(--sidebar-hover)] z-10">
            <tr className="text-left text-mav-secondary">
              <th className="px-3 py-2 font-medium">Time (VN)</th>
              <th className="px-3 py-2 font-medium">Task</th>
              <th className="px-3 py-2 font-medium">Reminder</th>
              <th className="px-3 py-2 font-medium">Dedupe key</th>
            </tr>
          </thead>
          <tbody>
            {log.rows.length === 0
              ? <tr><td colSpan={4} className="px-4 py-8 text-center text-mav-tertiary">No deliveries logged yet.</td></tr>
              : log.rows.map((row) => (
                <tr key={row.id} className="border-t border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]/40">
                  <td className="px-3 py-1.5 font-mono whitespace-nowrap text-mav-primary">{formatTime(row.fired_at_ms)}</td>
                  <td className="px-3 py-1.5 text-mav-primary max-w-[200px] truncate" title={row.task_title || ''}>{row.task_title || row.task_id}</td>
                  <td className="px-3 py-1.5 font-mono text-mav-secondary">{row.reminder_id}</td>
                  <td className="px-3 py-1.5 font-mono text-[10px] text-mav-tertiary max-w-[180px] truncate" title={row.dedupe_key}>{row.dedupe_key}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TasksTab({ tasks }: { tasks: ReminderTasks }) {
  return (
    <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl overflow-hidden shadow-sm">
      <div className="px-5 py-3 border-b border-[var(--border-color)] font-semibold text-sm text-mav-primary flex items-center gap-2">
        <Bell size={15} className="text-[var(--primary)]" /> Tasks with Reminders (top {tasks.limit})
      </div>
      {tasks.tasks.length === 0
        ? <p className="px-5 py-8 text-center text-mav-tertiary text-sm">No tasks with active reminders.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="bg-[var(--sidebar-hover)] text-left text-mav-secondary">
                  <th className="px-4 py-2 font-medium">Task</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Project</th>
                  <th className="px-4 py-2 font-medium">Reminders</th>
                </tr>
              </thead>
              <tbody>
                {tasks.tasks.map((t) => (
                  <tr key={t.id} className="border-t border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]/40">
                    <td className="px-4 py-2 text-mav-primary font-medium max-w-[200px] truncate">{t.title}</td>
                    <td className="px-4 py-2 text-mav-secondary">{t.status}</td>
                    <td className="px-4 py-2 text-mav-tertiary">{t.work_for || '\u2014'}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-1">
                        {t.reminders.map((r) => (
                          <span key={`${t.id}-${r.index}`} className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${r.dismissed ? 'bg-gray-200/50 dark:bg-gray-700/50 text-gray-400 line-through' : 'bg-[var(--primary-light)] text-[var(--primary)]'}`}>
                            {r.type}{r.dismissed ? ' \u00b7off' : ''}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

const inputCls = 'w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary placeholder:text-mav-tertiary focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)]';

function Card({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
      <div className="flex items-center gap-2 text-mav-primary font-semibold text-sm mb-4">{icon} {title}</div>
      {children}
    </div>
  );
}

function Dl({ children }: { children: React.ReactNode }) {
  return <dl className="space-y-2 text-[12px]">{children}</dl>;
}

function Dd({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2 items-start">
      <dt className="text-mav-tertiary shrink-0">{label}</dt>
      <dd className="font-mono text-mav-primary text-right break-all">{children}</dd>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-mav-secondary mb-1">{label}</label>
      {children}
    </div>
  );
}
"""

with open('d:/AIMaver/frontend/src/app/notifications/page.tsx', 'w', encoding='utf-8') as f:
    f.write(content)

print('Written', len(content.splitlines()), 'lines')
