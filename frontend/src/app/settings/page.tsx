'use client';

import { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';
import Link from 'next/link';
import Image from 'next/image';
import {
  ArrowLeft,
  Monitor,
  Bell,
  Plug,
  Globe,
  Palette,
  Smartphone,
  Webhook,
  Activity,
  User,
  Database,
  Download,
  Upload,
  Clock,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Menu,
  Check,
  AlertTriangle,
  PanelBottom,
  PanelTop,
  PanelLeft,
  PanelRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import type { ActivityEntry, UserProfileSettings, TotpSetupResponse } from '@/types';
import { useTheme } from '@/lib/theme-context';
import { useAuth } from '@/lib/auth-context';
import AuthGuard from '@/components/AuthGuard';
import {
  DOCK_ITEMS,
  DOCK_SETTINGS_EVENT,
  DOCK_EDGE_KEY,
  DOCK_HIDDEN_ITEMS_KEY,
  readDockEdge,
  readDockHiddenItems,
  type DockEdge,
} from '@/components/RightDock';

type TabId = 'general' | 'notifications' | 'integrations' | 'advanced' | 'profile' | 'data';

export default function SettingsPage() {
  return <AuthGuard><SettingsInner /></AuthGuard>;
}

function SettingsInner() {
  const [activeTab, setActiveTab] = useState<TabId>('general');
  const { theme, setTheme } = useTheme();
  const { user, refresh: refreshAuth } = useAuth();

  // ── Dock preferences (position + item visibility) ──────────────────────────
  // Initialized to SSR-safe defaults, then hydrated from localStorage on mount.
  const [dockEdge, setDockEdge] = useState<DockEdge>('bottom');
  const [dockHidden, setDockHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    const sync = () => {
      setDockEdge(readDockEdge());
      setDockHidden(readDockHiddenItems());
    };
    sync();
    window.addEventListener(DOCK_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(DOCK_SETTINGS_EVENT, sync);
  }, []);

  const applyDockEdge = (e: DockEdge) => {
    setDockEdge(e);
    localStorage.setItem(DOCK_EDGE_KEY, e);
    window.dispatchEvent(new CustomEvent(DOCK_SETTINGS_EVENT));
  };

  const toggleDockItem = (href: string) => {
    const next = new Set(dockHidden);
    if (next.has(href)) next.delete(href); else next.add(href);
    setDockHidden(next);
    localStorage.setItem(DOCK_HIDDEN_ITEMS_KEY, JSON.stringify([...next]));
    window.dispatchEvent(new CustomEvent(DOCK_SETTINGS_EVENT));
  };

  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  // Profile settings state
  const [profileSettings, setProfileSettings] = useState<UserProfileSettings>({ timezone: '', email_notify: '' });
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  // Activity log state
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookSecretSet, setWebhookSecretSet] = useState(false);
  const [maxNagLoops, setMaxNagLoops] = useState(10);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifMsg, setNotifMsg] = useState<string | null>(null);
  const [browserNotify, setBrowserNotify] = useState(true);
  const [browserPerm, setBrowserPerm] = useState<'default' | 'granted' | 'denied'>('default');

  // 2FA state
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpMsg, setTotpMsg] = useState<{ text: string; isError: boolean } | null>(null);
  // Disable 2FA state
  const [disablingTotp, setDisablingTotp] = useState(false);
  const [disablePw, setDisablePw] = useState('');
  const [disableCode, setDisableCode] = useState('');

  // Account deletion state
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState<string | null>(null);

  // Change password state
  const [changingPassword, setChangingPassword] = useState(false);
  const [cpCurrent, setCpCurrent] = useState('');
  const [cpNew, setCpNew] = useState('');
  const [cpConfirm, setCpConfirm] = useState('');
  const [cpLoading, setCpLoading] = useState(false);
  const [cpMsg, setCpMsg] = useState<{ text: string; isError: boolean } | null>(null);

  // General settings (localStorage)
  const [startOfWeek, setStartOfWeek] = useState<'mon' | 'sun'>('mon');
  const [dateFormat, setDateFormat] = useState<string>('dd/mm/yyyy');
  const [generalMsg, setGeneralMsg] = useState<{ text: string; isError: boolean } | null>(null);

  // Mobile sidebar
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setBrowserNotify(localStorage.getItem('mavernote_browser_notify') !== '0');
    if (typeof Notification !== 'undefined') setBrowserPerm(Notification.permission);
    const sow = localStorage.getItem('mavernote_start_of_week') as 'mon' | 'sun' | null;
    if (sow) setStartOfWeek(sow);
    const df = localStorage.getItem('mavernote_date_format');
    if (df) setDateFormat(df);
  }, []);

  useEffect(() => {
    if (activeTab !== 'notifications' && activeTab !== 'integrations' && activeTab !== 'advanced') return;
    let cancelled = false;
    (async () => {
      setNotifLoading(true);
      setNotifMsg(null);
      try {
        const s = await api.settings.notifications.get();
        if (cancelled) return;
        setWebhookUrl(s.webhookUrl || '');
        setMaxNagLoops(s.maxNagLoops ?? 10);
        setWebhookSecretSet(s.webhookSecretSet);
      } catch (e) {
        if (!cancelled) setNotifMsg(e instanceof Error ? e.message : 'Failed to load notification settings');
      } finally {
        if (!cancelled) setNotifLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'profile') return;
    let cancelled = false;
    setProfileLoading(true);
    setProfileMsg(null);
    api.profileSettings.get().then(s => {
      if (!cancelled) setProfileSettings(s);
    }).catch(e => {
      if (!cancelled) setProfileMsg(e instanceof Error ? e.message : 'Failed to load profile settings');
    }).finally(() => { if (!cancelled) setProfileLoading(false); });
    return () => { cancelled = true; };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'data' || !workspaceId) return;
    setActivityLoading(true);
    api.activity.list(workspaceId, { limit: 50 }).then(data => setActivityLog(Array.isArray(data) ? data : (data.rows ?? []))).catch(() => {}).finally(() => setActivityLoading(false));
  }, [activeTab, workspaceId]);

  const saveGeneralSettings = useCallback(() => {
    try {
      localStorage.setItem('mavernote_start_of_week', startOfWeek);
      localStorage.setItem('mavernote_date_format', dateFormat);
      setGeneralMsg({ text: 'General settings saved.', isError: false });
      setTimeout(() => setGeneralMsg(null), 3000);
    } catch {
      setGeneralMsg({ text: 'Failed to save settings.', isError: true });
    }
  }, [startOfWeek, dateFormat]);

  const saveProfile = useCallback(async () => {
    setProfileMsg(null);
    setProfileLoading(true);
    try {
      await api.profileSettings.update(profileSettings);
      setProfileMsg('Saved.');
    } catch (e) {
      setProfileMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setProfileLoading(false);
    }
  }, [profileSettings]);

  const testEmail = useCallback(async () => {
    setProfileMsg(null);
    try {
      await api.profileSettings.testEmail();
      setProfileMsg('Test email sent! Check your inbox.');
    } catch (e) {
      setProfileMsg(e instanceof Error ? e.message : 'Failed to send test email');
    }
  }, []);

  const saveReminderLimits = useCallback(async () => {
    setNotifMsg(null);
    setNotifLoading(true);
    try {
      await api.settings.notifications.put({ maxNagLoops });
      setNotifMsg('Saved.');
    } catch (e) {
      setNotifMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setNotifLoading(false);
    }
  }, [maxNagLoops]);

  const saveWebhook = useCallback(async () => {
    setNotifMsg(null);
    setNotifLoading(true);
    try {
      await api.settings.notifications.put({
        webhookUrl,
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
      });
      setWebhookSecret('');
      const s = await api.settings.notifications.get();
      setWebhookSecretSet(s.webhookSecretSet);
      setNotifMsg('Webhook saved.');
    } catch (e) {
      setNotifMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setNotifLoading(false);
    }
  }, [webhookUrl, webhookSecret]);

  const testWebhook = useCallback(async () => {
    setNotifMsg(null);
    try {
      await api.notifications.testWebhook();
      setNotifMsg('Test request sent (check your endpoint logs).');
    } catch (e) {
      setNotifMsg(e instanceof Error ? e.message : 'Test failed');
    }
  }, []);

  const clearReminderQueue = useCallback(async () => {
    if (!confirm('Clear all reminder delivery logs? Reminders may fire again.')) return;
    setNotifMsg(null);
    try {
      await api.notifications.clearQueue();
      setNotifMsg('Queue cleared.');
    } catch (e) {
      setNotifMsg(e instanceof Error ? e.message : 'Clear failed');
    }
  }, []);

  const handleStart2faSetup = async () => {
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      const data = await api.auth.totp.setup();
      setTotpSetup(data);
      setTotpCode('');
    } catch (e) {
      setTotpMsg({ text: e instanceof Error ? e.message : 'Setup failed', isError: true });
    } finally {
      setTotpLoading(false);
    }
  };

  const handleVerify2fa = async () => {
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      await api.auth.totp.verifySetup(totpCode);
      setTotpSetup(null);
      setTotpCode('');
      setTotpMsg({ text: '2FA enabled successfully.', isError: false });
      await refreshAuth();
    } catch (e) {
      setTotpMsg({ text: e instanceof Error ? e.message : 'Verification failed', isError: true });
    } finally {
      setTotpLoading(false);
    }
  };

  const handleDisable2fa = async () => {
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      await api.auth.totp.disable(disablePw, disableCode);
      setDisablingTotp(false);
      setDisablePw('');
      setDisableCode('');
      setTotpMsg({ text: '2FA disabled.', isError: false });
      await refreshAuth();
    } catch (e) {
      setTotpMsg({ text: e instanceof Error ? e.message : 'Disable failed', isError: true });
    } finally {
      setTotpLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteMsg(null);
    setDeleteLoading(true);
    try {
      await api.auth.deleteAccount(deletePassword);
      window.location.href = '/login';
    } catch (e) {
      setDeleteMsg(e instanceof Error ? e.message : 'Deletion failed');
      setDeleteLoading(false);
    }
  };

  const handleChangePassword = async () => {
    setCpMsg(null);
    if (cpNew !== cpConfirm) { setCpMsg({ text: 'New passwords do not match', isError: true }); return; }
    if (cpNew.length < 8) { setCpMsg({ text: 'Password must be at least 8 characters', isError: true }); return; }
    setCpLoading(true);
    try {
      await api.auth.updateProfile({ current_password: cpCurrent, password: cpNew });
      setCpMsg({ text: 'Password changed successfully. You may need to log in again on other devices.', isError: false });
      setCpCurrent(''); setCpNew(''); setCpConfirm('');
      setChangingPassword(false);
    } catch (e) {
      setCpMsg({ text: e instanceof Error ? e.message : 'Failed to change password', isError: true });
    } finally {
      setCpLoading(false);
    }
  };

  const totpEnabled = user?.totp_enabled === 1;

  const TAB_LABELS: Record<TabId, string> = {
    general: 'General',
    notifications: 'Notifications',
    integrations: 'Integrations',
    advanced: 'Advanced & Domain',
    profile: 'Profile & Email',
    data: 'Data & Activity',
  };

  const SidebarContent = () => (
    <>
      <div className="p-4 border-b border-[var(--border-color)] space-y-2">
        <Link
          href={getWorkspaceUrl(currentWorkspace)}
          className="flex items-center gap-2 text-mav-secondary hover:text-[var(--primary)] transition-colors text-sm font-medium"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <ArrowLeft size={16} />
          Back to workspace
        </Link>
        <Link
          href="/dashboard"
          className="block text-xs font-medium text-mav-tertiary hover:text-[var(--primary)] transition-colors pl-6"
          onClick={() => setMobileSidebarOpen(false)}
        >
          Dashboard
        </Link>
      </div>
      <div className="p-4 text-xs font-semibold uppercase tracking-wider text-mav-tertiary mb-2 mt-2">
        Settings
      </div>
      <nav className="flex-1 px-2 space-y-1">
        {(['general', 'notifications', 'profile', 'data'] as TabId[]).map(id => (
          <button
            key={id}
            type="button"
            onClick={() => { setActiveTab(id); setMobileSidebarOpen(false); }}
            className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
              activeTab === id ? 'bg-[var(--primary-light)] text-[var(--primary)]' : 'text-mav-primary hover:bg-[var(--sidebar-hover)]'
            }`}
          >
            {id === 'general' && <Monitor size={16} />}
            {id === 'notifications' && <Bell size={16} />}
            {id === 'profile' && <User size={16} />}
            {id === 'data' && <Database size={16} />}
            {TAB_LABELS[id]}
          </button>
        ))}
        {user?.role === 'admin' && (
          <>
            <button
              type="button"
              onClick={() => { setActiveTab('integrations'); setMobileSidebarOpen(false); }}
              className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                activeTab === 'integrations' ? 'bg-[var(--primary-light)] text-[var(--primary)]' : 'text-mav-primary hover:bg-[var(--sidebar-hover)]'
              }`}
            >
              <Plug size={16} />
              Integrations
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('advanced'); setMobileSidebarOpen(false); }}
              className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                activeTab === 'advanced' ? 'bg-[var(--primary-light)] text-[var(--primary)]' : 'text-mav-primary hover:bg-[var(--sidebar-hover)]'
              }`}
            >
              <Globe size={16} />
              Advanced & Domain
            </button>
          </>
        )}
      </nav>
    </>
  );

  return (
    <div className="flex h-screen bg-[var(--background)] overflow-hidden">
      {/* Mobile overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-40 mav-soft-overlay md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Settings Sidebar — desktop: always visible, mobile: slide-over */}
      <div className={`
        fixed md:static inset-y-0 left-0 z-50 md:z-auto
        w-64 border-r border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col
        transition-transform duration-200 ease-out
        ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
        <SidebarContent />
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-auto bg-[var(--background)] min-w-0">
        {/* Mobile top bar */}
        <div className="sticky top-0 z-30 relative flex items-center gap-3 px-4 py-3 border-b border-[var(--border-color)] bg-[var(--background)] md:hidden">
                    <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] text-mav-secondary transition-colors"
            aria-label="Open settings menu"
          >
            <Menu size={18} />
          </button>
          <span className="text-sm font-semibold text-mav-primary">{TAB_LABELS[activeTab]}</span>
        </div>

        <div className="w-full py-6 md:py-8 px-4 md:px-8">
          {activeTab === 'general' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">General Settings</h2>
                <p className="text-[13px] text-mav-tertiary">Manage application appearance and core preferences.</p>
              </div>

              <div className="grid gap-5 xl:grid-cols-2">
                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  <div className="flex items-center gap-3 mb-4 text-mav-primary font-semibold">
                    <Palette size={18} className="text-[var(--primary)]" />
                    Appearance & Theme
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <button
                      type="button"
                      onClick={() => setTheme('light')}
                      className={`p-4 border rounded-xl flex flex-col items-center gap-2 transition-all ${
                        theme === 'light' ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-light)]' : 'border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-full bg-white shadow-inner border border-gray-200 flex items-center justify-center">
                        <Monitor size={18} className="text-gray-400" />
                      </div>
                      <span className="text-sm font-medium text-mav-primary">Light Mode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('dark')}
                      className={`p-4 border rounded-xl flex flex-col items-center gap-2 transition-all ${
                        theme === 'dark' ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-light)]' : 'border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-full bg-[#1c1c1e] shadow-inner border border-[#333] flex items-center justify-center">
                        <Monitor size={18} className="text-gray-500" />
                      </div>
                      <span className="text-sm font-medium text-mav-primary">Dark Mode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('system')}
                      className={`p-4 border rounded-xl flex flex-col items-center gap-2 transition-all ${
                        theme === 'system' ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-light)]' : 'border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-full bg-gray-400 shadow-inner border border-gray-300 flex items-center justify-center">
                        <Monitor size={18} className="text-gray-500 mix-blend-difference" />
                      </div>
                      <span className="text-sm font-medium text-mav-primary">System Match</span>
                    </button>
                  </div>
                </div>

                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  {generalMsg && (
                    <div className={`mb-4 rounded-lg px-3 py-2.5 text-[13px] flex items-center gap-2 ${
                      generalMsg.isError
                        ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700'
                        : 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-700'
                    }`}>
                      {generalMsg.isError ? <AlertTriangle size={13} className="shrink-0" aria-hidden /> : <Check size={13} strokeWidth={3} className="shrink-0" aria-hidden />} {generalMsg.text}
                    </div>
                  )}
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex flex-col">
                      <span className="text-[14px] font-semibold text-mav-primary">Start of week</span>
                      <span className="text-[12px] text-mav-tertiary">Determines which day calendar starts on.</span>
                    </div>
                    <select
                      value={startOfWeek}
                      onChange={e => setStartOfWeek(e.target.value as 'mon' | 'sun')}
                      className="px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    >
                      <option value="mon">Monday</option>
                      <option value="sun">Sunday</option>
                    </select>
                  </div>
                  <div className="w-full h-px bg-[var(--border-color)] my-4" />
                  <div className="flex items-center justify-between mb-5">
                    <div className="flex flex-col">
                      <span className="text-[14px] font-semibold text-mav-primary">Date format</span>
                      <span className="text-[12px] text-mav-tertiary">Select how dates are rendered.</span>
                    </div>
                    <select
                      value={dateFormat}
                      onChange={e => setDateFormat(e.target.value)}
                      className="px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    >
                      <option value="dd/mm/yyyy">DD/MM/YYYY</option>
                      <option value="mm/dd/yyyy">MM/DD/YYYY</option>
                      <option value="yyyy-mm-dd">YYYY-MM-DD</option>
                    </select>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={saveGeneralSettings}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity"
                    >
                      Save preferences
                    </button>
                  </div>
                </div>
              </div>

              {/* Dock customization */}
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                <div className="flex items-center gap-3 mb-1 text-mav-primary font-semibold">
                  <PanelBottom size={18} className="text-[var(--primary)]" />
                  Dock
                </div>
                <p className="text-[12px] text-mav-tertiary mb-4">
                  Choose where the dock sits and which shortcuts it shows. Changes apply instantly and are saved on this device.
                </p>

                <div className="mb-5">
                  <span className="block text-[13px] font-semibold text-mav-primary mb-2">Position</span>
                  <div className="flex flex-wrap gap-2">
                    {([
                      { edge: 'top' as DockEdge, Icon: PanelTop, label: 'Top' },
                      { edge: 'left' as DockEdge, Icon: PanelLeft, label: 'Left' },
                      { edge: 'right' as DockEdge, Icon: PanelRight, label: 'Right' },
                      { edge: 'bottom' as DockEdge, Icon: PanelBottom, label: 'Bottom' },
                    ]).map(({ edge, Icon, label }) => (
                      <button
                        key={edge}
                        type="button"
                        onClick={() => applyDockEdge(edge)}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[13px] font-medium transition-all ${
                          dockEdge === edge
                            ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)]'
                            : 'border-[var(--border-color)] text-mav-primary hover:bg-[var(--sidebar-hover)]'
                        }`}
                      >
                        <Icon size={15} />
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-mav-tertiary mt-2">On small screens the dock always docks to the bottom.</p>
                </div>

                <div>
                  <span className="block text-[13px] font-semibold text-mav-primary mb-2">
                    Shortcuts
                    <span className="ml-2 font-normal text-mav-tertiary">
                      ({DOCK_ITEMS.length - dockHidden.size}/{DOCK_ITEMS.length} visible)
                    </span>
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                    {DOCK_ITEMS.map((item) => {
                      const hidden = dockHidden.has(item.href);
                      return (
                        <button
                          key={item.href}
                          type="button"
                          onClick={() => toggleDockItem(item.href)}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-all ${
                            hidden
                              ? 'border-[var(--border-color)] opacity-50 hover:opacity-80'
                              : 'border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]'
                          }`}
                          title={hidden ? `Show ${item.label} in dock` : `Hide ${item.label} from dock`}
                        >
                          <span
                            className="flex items-center justify-center w-7 h-7 rounded-lg shrink-0"
                            style={{ background: `color-mix(in srgb, ${item.color ?? 'var(--primary)'} 14%, transparent)`, color: item.color ?? 'var(--primary)' }}
                          >
                            <item.Icon size={15} strokeWidth={2} />
                          </span>
                          <span className={`flex-1 text-[13px] font-medium ${hidden ? 'line-through text-mav-tertiary' : 'text-mav-primary'}`}>
                            {item.label}
                          </span>
                          {hidden
                            ? <EyeOff size={14} className="text-mav-tertiary shrink-0" />
                            : <Eye size={14} className="text-[var(--primary)] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">Notifications & Reminders</h2>
                <p className="text-[13px] text-mav-tertiary">Configure how and when the system alerts you.</p>
                {notifMsg && (
                  <div className={`mt-3 rounded-lg px-3 py-2.5 text-[13px] flex items-center gap-2 ${
                    notifMsg.toLowerCase().includes('fail') || notifMsg.toLowerCase().includes('error')
                      ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700'
                      : 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-700'
                  }`}>
                    {notifMsg.toLowerCase().includes('fail') || notifMsg.toLowerCase().includes('error') ? <AlertTriangle size={13} className="shrink-0" aria-hidden /> : <Check size={13} strokeWidth={3} className="shrink-0" aria-hidden />} {notifMsg}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  <div className="flex gap-4 items-start">
                    <div className="p-2 bg-blue-100 dark:bg-blue-900/30 rounded-lg text-blue-600 dark:text-blue-400 mt-1">
                      <Smartphone size={20} />
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[14px] font-semibold text-mav-primary">Browser notifications</span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            className="sr-only peer"
                            checked={browserNotify && browserPerm !== 'denied'}
                            disabled={notifLoading}
                            onChange={async (e) => {
                              const on = e.target.checked;
                              if (on) {
                                if (typeof Notification !== 'undefined') {
                                  const p =
                                    Notification.permission === 'granted'
                                      ? 'granted'
                                      : await Notification.requestPermission();
                                  setBrowserPerm(p);
                                  if (p !== 'granted') {
                                    setBrowserNotify(false);
                                    try {
                                      localStorage.setItem('mavernote_browser_notify', '0');
                                    } catch {
                                      /* ignore */
                                    }
                                    return;
                                  }
                                }
                                setBrowserNotify(true);
                                try {
                                  localStorage.removeItem('mavernote_browser_notify');
                                } catch {
                                  /* ignore */
                                }
                              } else {
                                setBrowserNotify(false);
                                try {
                                  localStorage.setItem('mavernote_browser_notify', '0');
                                } catch {
                                  /* ignore */
                                }
                              }
                            }}
                          />
                          <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-[var(--primary)] peer-disabled:opacity-50"></div>
                        </label>
                      </div>
                      <p className="text-[12px] text-mav-tertiary mt-1 mb-2">
                        Desktop OS notifications (Windows, macOS, Linux) and Android when this tab is open. The backend streams reminder events over SSE; your browser shows them with the system notification UI.
                      </p>
                      <p className="text-[11px] text-mav-tertiary leading-relaxed border-t border-[var(--border-color)] pt-2">
                        <span className="font-medium text-mav-secondary">Same place as the lock icon menu:</span> In Edge, Chrome, and similar browsers, click the{' '}
                        <span className="font-medium text-mav-secondary">lock or site icon</span> left of the address bar →{' '}
                        <span className="font-medium text-mav-secondary">Permissions for this site</span> → set{' '}
                        <span className="font-medium text-mav-secondary">Notifications</span>. That panel is drawn by the browser; MaverNote cannot open it for you—it only matches what you see after allowing or changing permissions here.
                      </p>
                      <p className="text-[11px] text-mav-tertiary leading-relaxed mt-2">
                        <span className="font-medium text-mav-secondary">iPhone / Safari:</span> works when the site is open or added to Home Screen (Add to Home Screen). True background push on iOS requires Apple Push certificates and a service worker—not wired in this project yet.
                      </p>
                      {browserPerm === 'denied' && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-2">
                          Notifications are blocked for this site. Use the lock icon → Permissions for this site → Notifications → Allow, then turn the toggle above on again.
                        </p>
                      )}
                    </div>
                  </div>
                  
                </div>

                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  <div className="flex items-center gap-3 mb-4 text-mav-primary font-semibold">
                    <Activity size={18} className="text-[var(--primary)]" />
                    Reminder Queue System
                  </div>
                  <p className="text-sm text-mav-secondary mb-4 leading-relaxed">
                    The backend strictly guarantees that <strong className="text-mav-primary">Nagging / Persistent Reminders</strong> won&apos;t overwhelm your process queue.
                    It uses deduplication logic. Set the maximum number of times it can buzz you before auto-snoozing below:
                  </p>
                  
                  <div className="flex items-center justify-between gap-4 flex-wrap">
                    <span className="text-[13px] font-medium text-mav-primary">Max loops per nagging task</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={maxNagLoops}
                      disabled={notifLoading}
                      onChange={(e) => setMaxNagLoops(Number(e.target.value) || 1)}
                      className="w-20 px-3 py-1.5 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    />
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      disabled={notifLoading}
                      onClick={() => saveReminderLimits()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity disabled:opacity-50"
                    >
                      Save reminder limits
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'integrations' && user?.role === 'admin' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">Integrations & Hooks</h2>
                <p className="text-[13px] text-mav-tertiary">Connect external services, chatbots, and APIs.</p>
              </div>

              <div className="space-y-4">
                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  <div className="flex items-center gap-3 mb-4 text-mav-primary font-semibold">
                    <Webhook size={18} className="text-pink-500" />
                    Webhooks Config
                  </div>
                  <p className="text-xs text-mav-secondary mb-4">
                    When a time-based reminder fires (absolute, relative, or nagging), the backend POSTs JSON to this URL. Location-based reminders are handled in the browser and do not hit this webhook unless you add your own automation.
                  </p>
                  <div className="space-y-3">
                    <div>
                      <label className="text-[12px] font-medium text-mav-secondary block mb-1">Payload Webhook URL</label>
                      <input
                        type="url"
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://your-domain.com/webhook/endpoint"
                        disabled={notifLoading}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-mav-secondary block mb-1">
                        Secret Key (HMAC-SHA256, header <code className="text-[10px]">X-Maver-Signature</code>)
                      </label>
                      <input
                        type="password"
                        value={webhookSecret}
                        onChange={(e) => setWebhookSecret(e.target.value)}
                        placeholder={webhookSecretSet ? '•••••••• (leave blank to keep current)' : '••••••••••••••••'}
                        disabled={notifLoading}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                      />
                    </div>
                  </div>
                  {notifMsg && activeTab === 'integrations' && (
                    <p className="text-[12px] text-mav-secondary mt-2">{notifMsg}</p>
                  )}
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={notifLoading}
                      onClick={() => testWebhook()}
                      className="px-4 py-2 text-xs font-medium text-mav-secondary bg-[var(--sidebar-hover)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      Send test POST
                    </button>
                    <button
                      type="button"
                      disabled={notifLoading}
                      onClick={() => saveWebhook()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity disabled:opacity-50"
                    >
                      Save webhook
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'profile' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">Profile &amp; Email</h2>
                <p className="text-[13px] text-mav-tertiary">Timezone, email notification preferences and SMTP test.</p>
                {profileMsg && (
                  <div className={`mt-3 rounded-lg px-3 py-2.5 text-[13px] flex items-center gap-2 ${
                    profileMsg.toLowerCase().includes('fail') || profileMsg.toLowerCase().includes('error')
                      ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700'
                      : 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-700'
                  }`}>
                    {profileMsg.toLowerCase().includes('fail') || profileMsg.toLowerCase().includes('error') ? <AlertTriangle size={13} className="shrink-0" aria-hidden /> : <Check size={13} strokeWidth={3} className="shrink-0" aria-hidden />} {profileMsg}
                  </div>
                )}
              </div>

              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm space-y-5">
                <div className="flex items-center gap-3 mb-2 text-mav-primary font-semibold">
                  <Clock size={18} className="text-[var(--primary)]" />
                  Timezone &amp; Locale
                </div>
                <div>
                  <label className="text-[12px] font-medium text-mav-secondary block mb-1">Timezone</label>
                  <input
                    type="text"
                    value={profileSettings.timezone}
                    onChange={e => setProfileSettings(s => ({ ...s, timezone: e.target.value }))}
                    placeholder="e.g. Asia/Ho_Chi_Minh, America/New_York"
                    disabled={profileLoading}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                  />
                  <p className="text-[11px] text-mav-tertiary mt-1">Use IANA timezone identifiers. Affects recurring task scheduling.</p>
                </div>
                <div>
                  <label className="text-[12px] font-medium text-mav-secondary block mb-1">Email for notifications</label>
                  <input
                    type="email"
                    value={profileSettings.email_notify}
                    onChange={e => setProfileSettings(s => ({ ...s, email_notify: e.target.value }))}
                    placeholder="you@example.com"
                    disabled={profileLoading}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                  />
                  <p className="text-[11px] text-mav-tertiary mt-1">Used when the backend sends email reminders (requires a configured email provider).</p>
                </div>
                <div className="flex gap-2 justify-end pt-2">
                  <button
                    type="button"
                    disabled={profileLoading}
                    onClick={testEmail}
                    className="px-4 py-2 text-xs font-medium text-mav-secondary bg-[var(--sidebar-hover)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    Send test email
                  </button>
                  <button
                    type="button"
                    disabled={profileLoading}
                    onClick={saveProfile}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity disabled:opacity-50"
                  >
                    Save profile
                  </button>
                </div>
              </div>

              {/* 2FA Section */}
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-center gap-3 mb-1 text-mav-primary font-semibold">
                  <ShieldCheck size={18} className="text-[var(--primary)]" />
                  Two-Factor Authentication (2FA)
                  {totpEnabled && <span className="ml-2 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400">Enabled</span>}
                </div>
                <p className="text-[12px] text-mav-secondary">
                  Add an extra layer of security with an authenticator app (Google Authenticator, Authy, etc.).
                </p>

                {totpMsg && (
                  <div className={`rounded-lg p-3 text-[13px] ${totpMsg.isError ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700' : 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-700'}`}>
                    {totpMsg.text}
                  </div>
                )}

                {!totpEnabled && !totpSetup && (
                  <button
                    type="button"
                    disabled={totpLoading}
                    onClick={handleStart2faSetup}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity disabled:opacity-50"
                  >
                    <ShieldCheck size={14} />
                    {totpLoading ? 'Setting up…' : 'Enable 2FA'}
                  </button>
                )}

                {!totpEnabled && totpSetup && (
                  <div className="space-y-4">
                    <p className="text-[12px] text-mav-secondary">Scan this QR code with your authenticator app, then enter the 6-digit code below.</p>
                    <div className="flex justify-center">
                      <Image src={totpSetup.qr_code} alt="2FA QR Code" width={160} height={160} className="border border-[var(--border-color)] rounded-lg" />
                    </div>
                    <p className="text-[11px] text-mav-tertiary text-center">Can&apos;t scan? Enter manually: <code className="font-mono text-[11px] bg-[var(--sidebar-hover)] px-1 rounded">{totpSetup.secret}</code></p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={totpCode}
                        onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="6-digit code"
                        className="flex-1 px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)] text-center tracking-widest"
                      />
                      <button
                        type="button"
                        disabled={totpLoading || totpCode.length < 6}
                        onClick={handleVerify2fa}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg disabled:opacity-50"
                      >
                        {totpLoading ? 'Verifying…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setTotpSetup(null); setTotpCode(''); setTotpMsg(null); }}
                        className="px-4 py-2 text-xs font-medium text-mav-secondary bg-[var(--sidebar-hover)] hover:opacity-90 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {totpEnabled && !disablingTotp && (
                  <button
                    type="button"
                    onClick={() => setDisablingTotp(true)}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-red-600 border border-red-300 dark:border-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                  >
                    <ShieldOff size={14} />
                    Disable 2FA
                  </button>
                )}

                {totpEnabled && disablingTotp && (
                  <div className="space-y-3 border border-red-200 dark:border-red-800 rounded-lg p-4 bg-red-50 dark:bg-red-900/10">
                    <p className="text-[12px] text-red-700 dark:text-red-400 font-medium">Confirm identity to disable 2FA</p>
                    <input
                      type="password"
                      value={disablePw}
                      onChange={e => setDisablePw(e.target.value)}
                      placeholder="Current password"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-red-400"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={disableCode}
                      onChange={e => setDisableCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Authenticator code"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-red-400 text-center tracking-widest"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={totpLoading || !disablePw}
                        onClick={handleDisable2fa}
                        className="flex-1 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
                      >
                        {totpLoading ? 'Disabling…' : 'Confirm disable'}
                      </button>
                      <button type="button" onClick={() => { setDisablingTotp(false); setDisablePw(''); setDisableCode(''); }} className="px-4 py-2 text-xs text-mav-secondary bg-[var(--sidebar-hover)] rounded-lg">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

            {/* Change Password */}
            <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 text-mav-primary font-semibold">
                  <ShieldCheck size={18} className="text-[var(--primary)]" />
                  Change Password
                </div>
                {!changingPassword && (
                  <button
                    type="button"
                    onClick={() => { setChangingPassword(true); setCpMsg(null); }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg transition-opacity"
                  >
                    Change password
                  </button>
                )}
              </div>

              {cpMsg && (
                <div className={`rounded-lg p-3 text-[13px] ${cpMsg.isError ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700' : 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-700'}`}>
                  {cpMsg.text}
                </div>
              )}

              {changingPassword && (
                <div className="space-y-3">
                  <div>
                    <label className="text-[12px] font-medium text-mav-secondary block mb-1">Current password</label>
                    <input
                      type="password"
                      value={cpCurrent}
                      onChange={e => setCpCurrent(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-mav-secondary block mb-1">New password</label>
                    <input
                      type="password"
                      value={cpNew}
                      onChange={e => setCpNew(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-mav-secondary block mb-1">Confirm new password</label>
                    <input
                      type="password"
                      value={cpConfirm}
                      onChange={e => setCpConfirm(e.target.value)}
                      placeholder="Repeat new password"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    />
                  </div>
                  <div className="flex gap-2 justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => { setChangingPassword(false); setCpCurrent(''); setCpNew(''); setCpConfirm(''); setCpMsg(null); }}
                      className="px-4 py-2 text-xs text-mav-secondary bg-[var(--sidebar-hover)] rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={cpLoading || !cpCurrent || !cpNew || !cpConfirm}
                      onClick={handleChangePassword}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg disabled:opacity-50"
                    >
                      {cpLoading ? 'Saving…' : 'Save new password'}
                    </button>
                  </div>
                </div>
              )}
            </div>
            </div>
          )}

          {activeTab === 'data' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">Data &amp; Activity</h2>
                <p className="text-[13px] text-mav-tertiary">Import / export tasks and view recent workspace activity.</p>
              </div>

              {/* GDPR – Personal Data Export */}
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm space-y-3">
                <div className="flex items-center gap-3 mb-1 text-mav-primary font-semibold">
                  <Download size={18} className="text-[var(--primary)]" />
                  Personal Data Export (GDPR)
                </div>
                <p className="text-[12px] text-mav-secondary">Download a JSON file containing all your personal data: profile, tasks, docs, comments, and activity log.</p>
                <button
                  type="button"
                  onClick={() => api.auth.exportData()}
                  className="flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[var(--border-color)] bg-[var(--sidebar-hover)] hover:opacity-90 transition-opacity text-mav-primary"
                >
                  <Download size={13} /> Download my data
                </button>
              </div>

              {/* Import / Export */}
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-center gap-3 mb-2 text-mav-primary font-semibold">
                  <Database size={18} className="text-[var(--primary)]" />
                  Export Tasks
                </div>
                <p className="text-[12px] text-mav-secondary">Download all tasks in the current workspace as JSON or CSV.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => workspaceId && api.exportTasks(workspaceId, 'json')}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[var(--border-color)] bg-[var(--sidebar-hover)] hover:opacity-90 transition-opacity text-mav-primary"
                  >
                    <Download size={13} /> Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => workspaceId && api.exportTasks(workspaceId, 'csv')}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[var(--border-color)] bg-[var(--sidebar-hover)] hover:opacity-90 transition-opacity text-mav-primary"
                  >
                    <Download size={13} /> Export CSV
                  </button>
                </div>

                <div className="w-full h-px bg-[var(--border-color)]" />

                <div className="flex items-center gap-3 mb-2 text-mav-primary font-semibold">
                  <Upload size={18} className="text-[var(--primary)]" />
                  Import Tasks (JSON)
                </div>
                <p className="text-[12px] text-mav-secondary">Upload a JSON file exported from this app (array of task objects). Up to 1000 tasks.</p>
                <input
                  type="file"
                  accept=".json"
                  className="text-[12px] text-mav-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-[var(--primary-light)] file:text-[var(--primary)] hover:file:opacity-80"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file || !workspaceId) return;
                    try {
                      const text = await file.text();
                      const tasks = JSON.parse(text);
                      if (!Array.isArray(tasks)) { alert('Invalid format: expected a JSON array.'); return; }
                      const result = await api.importTasks(workspaceId, tasks);
                      alert(`Imported ${result.imported} tasks successfully.`);
                    } catch (err) {
                      alert('Import failed: ' + (err instanceof Error ? err.message : String(err)));
                    }
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Activity Log */}
              <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                <div className="flex items-center gap-3 mb-4 text-mav-primary font-semibold">
                  <Activity size={18} className="text-[var(--primary)]" />
                  Recent Activity
                </div>
                {activityLoading && <div className="text-[13px] text-mav-tertiary">Loading...</div>}
                {!activityLoading && activityLog.length === 0 && (
                  <div className="text-[13px] text-mav-tertiary text-center py-6">No activity recorded yet.</div>
                )}
                <div className="space-y-2">
                  {activityLog.map(entry => (
                    <div key={entry.id} className="flex items-start gap-3 py-2 border-b border-[var(--border-color)] last:border-0">
                      <span className="w-2 h-2 rounded-full bg-[var(--primary)] mt-1.5 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <span className="text-[12px] font-medium text-mav-primary">{entry.user_name || 'User'}</span>
                        <span className="text-[12px] text-mav-secondary"> {entry.action} </span>
                        <span className="text-[12px] font-medium text-mav-primary">{entry.entity_title || entry.entity_id}</span>
                      </div>
                      <span className="text-[11px] text-mav-tertiary shrink-0">{new Date(entry.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Account Deletion (GDPR right to erasure) */}
              <div className="bg-red-50 dark:bg-[#2a1315] border border-red-200 dark:border-red-900/50 rounded-xl p-5 shadow-sm">
                <div className="flex items-center gap-3 mb-2 text-red-700 dark:text-red-400 font-semibold">
                  <Trash2 size={18} />
                  Delete my account
                </div>
                <p className="text-[12px] text-red-600/80 dark:text-red-400/80 mb-4">
                  Permanently deletes your account and all workspaces you own, including tasks, docs, and all associated data. This cannot be undone.
                </p>
                {!deletingAccount ? (
                  <button
                    type="button"
                    onClick={() => setDeletingAccount(true)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
                  >
                    Delete my account
                  </button>
                ) : (
                  <div className="space-y-3">
                    {deleteMsg && <p className="text-[12px] text-red-700 dark:text-red-300">{deleteMsg}</p>}
                    <input
                      type="password"
                      value={deletePassword}
                      onChange={e => setDeletePassword(e.target.value)}
                      placeholder="Enter current password to confirm"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-[#1c0506] text-mav-primary outline-none focus:ring-2 focus:ring-red-500"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={deleteLoading || !deletePassword}
                        onClick={handleDeleteAccount}
                        className="flex-1 px-4 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50 transition-colors"
                      >
                        {deleteLoading ? 'Deleting…' : 'I understand, delete everything'}
                      </button>
                      <button type="button" onClick={() => { setDeletingAccount(false); setDeletePassword(''); setDeleteMsg(null); }} className="px-4 py-2 text-xs text-mav-secondary bg-[var(--sidebar-hover)] rounded-lg">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'advanced' && user?.role === 'admin' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div>
                <h2 className="text-2xl font-bold text-mav-primary mb-1">Advanced Settings</h2>
                <p className="text-[13px] text-mav-tertiary">Domain setup, database cleanup and hazardous actions.</p>
              </div>

              <div className="space-y-4">
                <div className="bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl p-5 shadow-sm">
                  <div className="flex flex-col mb-4">
                    <span className="text-[14px] font-semibold text-mav-primary">Custom Domain Configuration</span>
                    <span className="text-[12px] text-mav-tertiary">Map your tasks and share links to your own domain.</span>
                  </div>
                  <div className="flex gap-2 mb-4">
                    <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-[var(--border-color)] bg-[var(--sidebar-hover)] text-[13px] text-mav-secondary">https://</span>
                    <input 
                      type="text" 
                      placeholder="tasks.yourdomain.com"
                      className="flex-1 px-3 py-2 text-sm rounded-r-lg border border-l border-[var(--border-color)] bg-[var(--background)] text-mav-primary outline-none focus:ring-2 focus:ring-[var(--primary)]" 
                    />
                  </div>
                  <div className="p-3 bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300 rounded-lg text-xs leading-relaxed border border-blue-100 dark:border-blue-900/50">
                    <strong>Note:</strong> Custom domains are configured at your hosting / reverse proxy (DNS to the machine that runs this app). This UI is for your reference only.
                  </div>
                </div>

                <div className="bg-red-50 dark:bg-[#2a1315] border border-red-200 dark:border-red-900/50 rounded-xl p-5 shadow-sm mt-8">
                  <h3 className="text-red-700 dark:text-red-400 font-bold mb-1 text-sm">Danger Zone</h3>
                  <p className="text-red-600/80 dark:text-red-400/80 text-xs mb-4">Proceeding with these actions is irreversible.</p>
                  
                  <div className="flex items-center justify-between border-t border-red-200 dark:border-red-900/50 pt-4 gap-4">
                    <div className="flex flex-col">
                      <span className="text-[13px] font-semibold text-red-700 dark:text-red-400">Clear all Reminders Queue</span>
                      <span className="text-[11px] text-red-600/70 dark:text-red-400/70">Clears delivery log so absolute/relative reminders can fire again; webhook history resets.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => clearReminderQueue()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-800 rounded-lg transition-colors shrink-0"
                    >
                      Clear queue
                    </button>
                  </div>
                  {notifMsg && activeTab === 'advanced' && (
                    <p className="text-[12px] text-mav-secondary mt-3">{notifMsg}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
