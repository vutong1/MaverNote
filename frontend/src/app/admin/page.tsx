'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import type { User, AdminStats, AdminUserActivity } from '@/types';
import {
  ArrowLeft, Users, Shield, ShieldCheck, ShieldX, Trash2, CheckCircle,
  XCircle, Clock, HardDrive, Activity, RefreshCw, Search, ChevronDown,
  UserPlus, Eye, EyeOff, Settings, BarChart3, Database, Download, Plus, AlertCircle, CreditCard,
  Mail, ListTree, X, FolderKanban, Bell,
} from 'lucide-react';

type BackupFile = { name: string; size: number; created_at: string };

/** pg BIGINT often arrives as string in JSON; guard so we never show "NaN undefined". */
function formatBytes(bytes: number | string | null | undefined): string {
  const n = typeof bytes === 'string' ? parseInt(bytes, 10) : Number(bytes);
  const b = Number.isFinite(n) && n >= 0 ? n : 0;
  if (b === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((b / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const d = new Date(dateStr + 'Z');
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString();
}

/** Visible bar width: avoids 0% when usage is tiny but non-zero. */
function storageBarWidthPct(used: number, limit: number): number {
  if (limit <= 0) return 0;
  const raw = (used / limit) * 100;
  if (used <= 0) return 0;
  return Math.min(100, Math.max(raw, 0.5));
}

function maxStorageBytesForUser(stats: AdminStats | null, u: User): number {
  if (stats?.poolCapBytes == null) return Number.MAX_SAFE_INTEGER;
  const allocated = Number(stats.poolAllocatedBytes) || 0;
  const userLimit = Number(u.storage_limit_bytes) || 0;
  const others = allocated - userLimit;
  return Math.max(0, (Number(stats.poolCapBytes) || 0) - others);
}

type Tab = 'overview' | 'users' | 'pending' | 'backups';

export default function AdminPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('overview');
  const [users, setUsers] = useState<User[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Backup state
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupCreating, setBackupCreating] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [deletingBackup, setDeletingBackup] = useState<string | null>(null);

  // Edit user modal state
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<'admin' | 'user'>('user');
  const [editPassword, setEditPassword] = useState('');
  const [editStorageLimit, setEditStorageLimit] = useState('');
  const [showEditPw, setShowEditPw] = useState(false);

  // User details modal (admin support view — read-only)
  const [detailsUser, setDetailsUser] = useState<User | null>(null);
  const [detailsData, setDetailsData] = useState<AdminUserActivity | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');

  const openDetails = useCallback(async (u: User) => {
    setDetailsUser(u);
    setDetailsData(null);
    setDetailsError('');
    setDetailsLoading(true);
    try {
      setDetailsData(await api.admin.userActivity(u.id));
    } catch (e) {
      setDetailsError(e instanceof Error ? e.message : 'Failed to load user activity');
    } finally {
      setDetailsLoading(false);
    }
  }, []);

  // Create user modal
  const [showCreate, setShowCreate] = useState(false);
  const [createEmail, setCreateEmail] = useState('');
  const [createName, setCreateName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRole, setCreateRole] = useState<'admin' | 'user'>('user');

  useEffect(() => {
    if (!authLoading && (!user || user.role !== 'admin')) {
      router.replace('/workspaces');
    }
  }, [authLoading, user, router]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [u, s] = await Promise.all([api.admin.users(), api.admin.stats()]);
      setUsers(u);
      setStats(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user?.role === 'admin') loadData(); }, [user, loadData]);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    try {
      const res = await api.system.listBackups();
      setBackups(res.backups);
    } catch {
      setBackupMsg({ text: 'Failed to load backups', isError: true });
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => { if (tab === 'backups' && user?.role === 'admin') loadBackups(); }, [tab, user, loadBackups]);

  const handleCreateBackup = async () => {
    setBackupCreating(true);
    setBackupMsg(null);
    try {
      const res = await api.system.createBackup();
      setBackups(prev => [res.backup, ...prev]);
      setBackupMsg({ text: `Backup created: ${res.backup.name}`, isError: false });
    } catch (err) {
      setBackupMsg({ text: err instanceof Error ? err.message : 'Backup failed', isError: true });
    } finally {
      setBackupCreating(false);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    if (!confirm(`Delete backup ${filename}? This cannot be undone.`)) return;
    setDeletingBackup(filename);
    try {
      await api.system.deleteBackup(filename);
      setBackups(prev => prev.filter(b => b.name !== filename));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingBackup(null);
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    try {
      const url = api.system.backupDownloadUrl(filename);
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleApprove = async (id: string) => {
    setActionLoading(id);
    try {
      const updated = await api.admin.approveUser(id);
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleRevoke = async (id: string) => {
    setActionLoading(id);
    try {
      const updated = await api.admin.revokeUser(id);
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async (id: string, email: string) => {
    if (!confirm(`Delete user ${email}? This cannot be undone.`)) return;
    setActionLoading(id);
    try {
      await api.admin.deleteUser(id);
      setUsers((prev) => prev.filter((u) => u.id !== id));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleEditSave = async () => {
    if (!editUser) return;
    setActionLoading(editUser.id);
    try {
      const body: Record<string, unknown> = { name: editName, role: editRole };
      if (editPassword) body.password = editPassword;
      const limitBytes = parseFloat(editStorageLimit) * 1024 * 1024 * 1024;
      if (!isNaN(limitBytes) && limitBytes >= 0) {
        const maxB = maxStorageBytesForUser(stats, editUser);
        const clamped = Math.min(Math.round(limitBytes), maxB);
        if (clamped < Math.round(limitBytes)) {
          alert(`Storage limit cannot exceed ${formatBytes(maxB)} for the current pool (sum of all user limits must stay within the instance cap).`);
          setActionLoading(null);
          return;
        }
        body.storage_limit_bytes = clamped;
      }
      const updated = await api.admin.updateUser(editUser.id, body as Partial<User> & { password?: string });
      setUsers((prev) => prev.map((u) => (u.id === editUser.id ? updated : u)));
      setEditUser(null);
      try {
        setStats(await api.admin.stats());
      } catch {
        /* pool totals best-effort */
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleCreate = async () => {
    if (!createEmail || !createPassword) { alert('Email and password required'); return; }
    setActionLoading('__create__');
    try {
      await api.auth.register(createEmail, createPassword, createName);
      // If admin creates user, auto-approve
      const allUsers = await api.admin.users();
      const newUser = allUsers.find((u) => u.email.toLowerCase() === createEmail.toLowerCase());
      if (newUser) {
        const body: Record<string, unknown> = { approved: true };
        if (createRole === 'admin') body.role = 'admin';
        await api.admin.updateUser(newUser.id, body as Partial<User>);
      }
      setShowCreate(false);
      setCreateEmail(''); setCreateName(''); setCreatePassword(''); setCreateRole('user');
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed');
    } finally {
      setActionLoading(null);
    }
  };

  const openEdit = (u: User) => {
    setEditUser(u);
    setEditName(u.name);
    setEditRole(u.role);
    setEditPassword('');
    setEditStorageLimit(((Number(u.storage_limit_bytes) || 0) / (1024 ** 3)).toFixed(1));
    setShowEditPw(false);
  };

  const filteredUsers = users.filter((u) => {
    const q = search.toLowerCase();
    return u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
  });

  const pendingUsers = users.filter((u) => !u.approved && u.role !== 'admin');

  if (authLoading || !user || user.role !== 'admin') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--background)]">
        <div className="w-5 h-5 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-[var(--border-color)]" style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)' }}>
        <div className="relative flex items-center justify-between px-4 sm:px-6 lg:px-8 py-3 w-full">
          <div className="flex items-center gap-3">
            <Link href={getWorkspaceUrl(currentWorkspace)} className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }} aria-label="Back">
              <ArrowLeft size={18} />
            </Link>
            <div className="flex items-center gap-2">
              <Shield size={20} className="text-[var(--primary)]" />
              <h1 className="text-[17px] font-semibold tracking-tight">Admin Dashboard</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={loadData} className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }}>
              <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
            </button>
            <Link href="/settings" className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }}>
              <Settings size={17} />
            </Link>
            <Link href="/email-automations" className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }} title="Email automations">
              <Mail size={17} />
            </Link>
            <Link href="/billing" className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }} title="Billing">
              <CreditCard size={17} />
            </Link>
          </div>
        </div>
      </header>

      {/* Tabs */}
      <div className="border-b border-[var(--border-color)]">
        <div className="flex gap-0 px-4 sm:px-6 lg:px-8 overflow-x-auto">
          {([['overview', 'Overview', BarChart3], ['users', 'All Users', Users], ['pending', `Pending (${pendingUsers.length})`, Clock], ['backups', 'Backups', Database]] as [Tab, string, typeof Users][]).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-4 py-3 text-[13px] font-medium border-b-2 transition-colors ${
                tab === key ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-transparent hover:text-[var(--text-secondary)]'
              }`}
              style={tab !== key ? { color: 'var(--text-tertiary)' } : undefined}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
      </div>

      <main className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {error && (
          <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-[13px] text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* ═══ OVERVIEW TAB ═══ */}
        {tab === 'overview' && stats && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: 'Total Users', value: stats.totalUsers, icon: Users },
                { label: 'Approved', value: stats.approvedUsers, icon: CheckCircle },
                { label: 'Pending', value: stats.pendingUsers, icon: Clock },
                { label: 'Admins', value: stats.adminCount, icon: Shield },
                { label: 'Storage Used', value: formatBytes(stats.totalStorageUsed), icon: HardDrive },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <s.icon size={14} style={{ color: 'var(--text-tertiary)' }} />
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>{s.label}</span>
                  </div>
                  <div className="text-[22px] font-semibold tabular-nums">{s.value}</div>
                </div>
              ))}
            </div>

            {stats.poolCapBytes != null && (
              <div className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5">
                <h3 className="text-[14px] font-semibold mb-2 flex items-center gap-2">
                  <HardDrive size={15} className="text-[var(--primary)]" /> Instance storage pool
                </h3>
                <p className="text-[12px] mb-3 leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                  Total quota users may be assigned is capped by this pool (default:{' '}
                  {stats.capSource === 'disk'
                    ? `${((stats.poolFraction ?? 0.5) * 100).toFixed(0)}% of VPS disk`
                    : stats.capSource === 'env'
                      ? 'MAVERNOTE_STORAGE_POOL_CAP_BYTES'
                      : 'fallback when disk size is unavailable'}
                  ). Sum of all per-user limits must not exceed the pool cap.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[13px]">
                  <div className="rounded-lg border border-[var(--border-color)] px-3 py-2.5">
                    <div style={{ color: 'var(--text-tertiary)' }} className="text-[11px] mb-0.5">Pool cap</div>
                    <div className="font-semibold tabular-nums">{formatBytes(stats.poolCapBytes)}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-color)] px-3 py-2.5">
                    <div style={{ color: 'var(--text-tertiary)' }} className="text-[11px] mb-0.5">Allocated (sum of limits)</div>
                    <div className="font-semibold tabular-nums">{formatBytes(stats.poolAllocatedBytes ?? 0)}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-color)] px-3 py-2.5">
                    <div style={{ color: 'var(--text-tertiary)' }} className="text-[11px] mb-0.5">Used (actual)</div>
                    <div className="font-semibold tabular-nums">{formatBytes(stats.poolUsedBytes ?? stats.totalStorageUsed)}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-color)] px-3 py-2.5">
                    <div style={{ color: 'var(--text-tertiary)' }} className="text-[11px] mb-0.5">VPS disk (read)</div>
                    <div className="font-semibold tabular-nums">
                      {stats.diskTotalBytes != null ? formatBytes(stats.diskTotalBytes) : '—'}
                      {stats.diskFreeBytes != null && (
                        <span className="block text-[11px] font-normal mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                          {formatBytes(stats.diskFreeBytes)} free
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {stats.diskPath && (
                  <p className="text-[11px] mt-2 font-mono truncate" style={{ color: 'var(--text-tertiary)' }} title={stats.diskPath}>
                    Path: {stats.diskPath}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5">
                <h3 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
                  <Database size={15} className="text-[var(--primary)]" /> System Resources
                </h3>
                <div className="space-y-2.5 text-[13px]">
                  {[
                    ['Tasks', stats.totalTasks],
                    ['Documents', stats.totalDocs],
                    ['Categories', stats.totalCategories],
                    ['Share Links', stats.totalShares],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="flex justify-between">
                      <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                      <span className="font-medium tabular-nums">{val}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5">
                <h3 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
                  <Activity size={15} className="text-[var(--primary)]" /> Recent Logins
                </h3>
                {stats.recentLogins.length === 0 ? (
                  <p className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>No logins recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {stats.recentLogins.map((u) => (
                      <div key={u.id} className="flex items-center justify-between text-[13px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-6 h-6 rounded-full bg-[var(--sidebar-hover)] flex items-center justify-center text-[10px] font-semibold shrink-0" style={{ color: 'var(--text-secondary)' }}>
                            {u.name.charAt(0).toUpperCase()}
                          </div>
                          <span className="truncate" style={{ color: 'var(--text-primary)' }}>{u.name}</span>
                          {u.role === 'admin' && (
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded-md font-medium shrink-0 border"
                              style={{
                                color: 'var(--primary)',
                                borderColor: 'color-mix(in srgb, var(--primary) 28%, var(--border-color))',
                                background: 'var(--primary-light)',
                              }}
                            >
                              admin
                            </span>
                          )}
                        </div>
                        <span className="text-[12px] shrink-0 ml-2" style={{ color: 'var(--text-tertiary)' }}>{timeAgo(u.last_login_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ═══ USERS TAB ═══ */}
        {(tab === 'users' || tab === 'pending') && (
          <>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[200px] max-w-[360px]">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search users..."
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] pl-9 pr-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]"
                  style={{ color: 'var(--text-primary)' }}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] text-white px-3 py-2 text-[13px] font-medium hover:opacity-90 transition-opacity"
              >
                <UserPlus size={15} /> Add User
              </button>
            </div>

            {/* User table */}
            <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="bg-[var(--sidebar-hover)]">
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>User</th>
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Role</th>
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Status</th>
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Storage</th>
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Last Login</th>
                      <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Registered</th>
                      <th className="text-right px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-color)]">
                    {(tab === 'pending' ? pendingUsers : filteredUsers).map((u) => {
                      const usedB = Number(u.storage_used_bytes) || 0;
                      const limitB = Number(u.storage_limit_bytes) || 0;
                      const storageRatio = limitB > 0 ? usedB / limitB : 0;
                      const barW = storageBarWidthPct(usedB, limitB);
                      const isDisabled = actionLoading === u.id;
                      return (
                        <tr key={u.id} className="bg-[var(--card-bg-solid)] hover:bg-[var(--sidebar-hover)] transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-[var(--sidebar-hover)] flex items-center justify-center text-[12px] font-semibold shrink-0" style={{ color: 'var(--text-secondary)' }}>
                                {u.name.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div className="font-medium truncate">{u.name}</div>
                                <div className="text-[12px] truncate" style={{ color: 'var(--text-tertiary)' }}>{u.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {u.role === 'admin' ? (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium leading-none"
                                style={{
                                  color: 'var(--primary)',
                                  borderColor: 'color-mix(in srgb, var(--primary) 28%, var(--border-color))',
                                  background: 'var(--primary-light)',
                                }}
                              >
                                <ShieldCheck className="shrink-0 opacity-90" size={13} strokeWidth={1.75} aria-hidden />
                                Admin
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center rounded-md border border-[var(--border-color)] bg-[var(--sidebar-hover)] px-2.5 py-1 text-[12px] font-medium leading-none"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                User
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {u.approved ? (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium leading-none"
                                style={{
                                  color: 'var(--success)',
                                  borderColor: 'color-mix(in srgb, var(--success) 32%, var(--border-color))',
                                  background: 'color-mix(in srgb, var(--success) 11%, var(--card-bg-solid))',
                                }}
                              >
                                <CheckCircle className="shrink-0 opacity-90" size={13} strokeWidth={1.75} aria-hidden />
                                Approved
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium leading-none"
                                style={{
                                  color: 'var(--warning)',
                                  borderColor: 'color-mix(in srgb, var(--warning) 35%, var(--border-color))',
                                  background: 'color-mix(in srgb, var(--warning) 12%, var(--card-bg-solid))',
                                }}
                              >
                                <Clock className="shrink-0 opacity-90" size={13} strokeWidth={1.75} aria-hidden />
                                Pending
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[12px]">
                              {formatBytes(usedB)} / {formatBytes(limitB)}
                            </div>
                            <div className="w-20 h-1.5 rounded-full bg-[var(--border-color)] mt-1 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${barW}%`,
                                  background: storageRatio > 0.9 ? '#ff3b30' : storageRatio > 0.7 ? '#ff9500' : 'var(--primary)',
                                }}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>{timeAgo(u.last_login_at)}</td>
                          <td className="px-4 py-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>{new Date(u.created_at + 'Z').toLocaleDateString()}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              {!u.approved && u.role !== 'admin' && (
                                <button disabled={isDisabled} onClick={() => handleApprove(u.id)} className="p-1.5 rounded-lg hover:bg-green-100 dark:hover:bg-green-900/20 transition-colors text-green-600" title="Approve">
                                  <CheckCircle size={15} />
                                </button>
                              )}
                              {u.approved && u.role !== 'admin' && (
                                <button disabled={isDisabled} onClick={() => handleRevoke(u.id)} className="p-1.5 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/20 transition-colors text-amber-600" title="Revoke">
                                  <ShieldX size={15} />
                                </button>
                              )}
                              <button onClick={() => openDetails(u)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }} title="View projects & tasks">
                                <ListTree size={15} />
                              </button>
                              <button onClick={() => openEdit(u)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }} title="Edit user">
                                <Settings size={15} />
                              </button>
                              {u.id !== user?.id && (
                                <button disabled={isDisabled} onClick={() => handleDelete(u.id, u.email)} className="p-1.5 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/20 transition-colors text-red-500" title="Delete">
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {(tab === 'pending' ? pendingUsers : filteredUsers).length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
                          {tab === 'pending' ? 'No pending users.' : 'No users found.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ═══ BACKUPS TAB ═══ */}
        {tab === 'backups' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h2 className="text-[16px] font-semibold">Database Backups</h2>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  Automated daily backups (max 7). Click &ldquo;New Backup&rdquo; to create one immediately.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadBackups}
                  disabled={backupsLoading}
                  className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors"
                  style={{ color: 'var(--text-tertiary)' }}
                  title="Refresh"
                >
                  <RefreshCw size={16} className={backupsLoading ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={handleCreateBackup}
                  disabled={backupCreating}
                  className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] text-white px-3 py-2 text-[13px] font-medium hover:opacity-90 transition-opacity disabled:opacity-60"
                >
                  {backupCreating ? (
                    <><div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> Creating...</>
                  ) : (
                    <><Plus size={14} /> New Backup</>
                  )}
                </button>
              </div>
            </div>

            {backupMsg && (
              <div className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-[13px] ${backupMsg.isError ? 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300' : 'bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-300'}`}>
                {backupMsg.isError ? <AlertCircle size={14} /> : <CheckCircle size={14} />}
                {backupMsg.text}
              </div>
            )}

            <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
              {backupsLoading && backups.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
                  <div className="w-4 h-4 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin mr-2" /> Loading...
                </div>
              ) : backups.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <Database size={32} className="mb-3" style={{ color: 'var(--text-tertiary)' }} />
                  <p className="text-[13px] font-medium">No backups yet</p>
                  <p className="text-[12px] mt-1" style={{ color: 'var(--text-tertiary)' }}>Create your first backup using the button above.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="bg-[var(--sidebar-hover)]">
                        <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>File Name</th>
                        <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Size</th>
                        <th className="text-left px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Created</th>
                        <th className="text-right px-4 py-3 font-medium" style={{ color: 'var(--text-secondary)' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {backups.map((b, idx) => (
                        <tr key={b.name} className="bg-[var(--card-bg-solid)] hover:bg-[var(--sidebar-hover)] transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Database size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                              <span className="font-mono text-[12px] truncate max-w-[320px]">{b.name}</span>
                              {idx === 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--primary-light)] text-[var(--primary)] font-semibold shrink-0">Latest</span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>{formatBytes(b.size)}</td>
                          <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>
                            <div>{new Date(b.created_at).toLocaleDateString()}</div>
                            <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{new Date(b.created_at).toLocaleTimeString()}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => handleDownloadBackup(b.name)}
                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-[var(--primary-light)] text-[var(--primary)] transition-colors text-[12px] font-medium"
                                title="Download"
                              >
                                <Download size={13} /> Download
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteBackup(b.name)}
                                disabled={deletingBackup === b.name}
                                className="p-1.5 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/20 transition-colors text-red-500 disabled:opacity-40"
                                title="Delete"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ═══ EDIT USER MODAL ═══ */}
      {detailsUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 mav-soft-overlay" onClick={() => setDetailsUser(null)}>
          <div
            className="w-full max-w-[760px] max-h-[85vh] flex flex-col rounded-2xl border border-[var(--border-color)] glass-surface-strong modal-dialog-animate"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 p-6 pb-4 border-b border-[var(--border-color)]">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold flex items-center gap-2">
                  <ListTree size={16} style={{ color: 'var(--primary)' }} />
                  {detailsUser.name || detailsUser.email}
                </h2>
                <p className="text-[12px] mt-0.5 truncate" style={{ color: 'var(--text-tertiary)' }}>
                  {detailsUser.email} · read-only support view
                </p>
              </div>
              <button onClick={() => setDetailsUser(null)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] shrink-0" style={{ color: 'var(--text-secondary)' }} title="Close">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 pt-4 space-y-5">
              {detailsLoading && (
                <p className="text-[13px] flex items-center gap-2" style={{ color: 'var(--text-tertiary)' }}>
                  <RefreshCw size={14} className="animate-spin" /> Loading…
                </p>
              )}
              {detailsError && (
                <p className="text-[13px] flex items-center gap-2" style={{ color: 'var(--danger, #ff3b30)' }}>
                  <AlertCircle size={14} /> {detailsError}
                </p>
              )}

              {detailsData && (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { label: 'Open tasks', value: detailsData.taskCounts.open },
                      { label: 'Completed', value: detailsData.taskCounts.completed },
                      { label: 'Total', value: detailsData.taskCounts.total },
                    ].map((s) => (
                      <div key={s.label} className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] px-3 py-2.5">
                        <div className="text-[18px] font-semibold leading-tight">{s.value}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{s.label}</div>
                      </div>
                    ))}
                  </div>

                  <section>
                    <h3 className="text-[13px] font-semibold mb-2 flex items-center gap-1.5">
                      <Users size={14} style={{ color: 'var(--text-tertiary)' }} />
                      Workspaces ({detailsData.workspaces.length})
                    </h3>
                    {detailsData.workspaces.length === 0 ? (
                      <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No workspaces.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {detailsData.workspaces.map((w) => (
                          <span key={w.id} className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-color)] bg-[var(--sidebar-hover)] px-2.5 py-1 text-[12px]">
                            {w.name}
                            <span className="opacity-60">{w.is_owner ? 'owner' : w.role}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </section>

                  <section>
                    <h3 className="text-[13px] font-semibold mb-2 flex items-center gap-1.5">
                      <FolderKanban size={14} style={{ color: 'var(--text-tertiary)' }} />
                      Projects ({detailsData.projects.length})
                    </h3>
                    {detailsData.projects.length === 0 ? (
                      <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No projects.</p>
                    ) : (
                      <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
                        {detailsData.projects.map((p, i) => (
                          <div key={p.id} className={`flex items-center justify-between gap-3 px-3 py-2 text-[12px] ${i > 0 ? 'border-t border-[var(--border-color)]' : ''}`}>
                            <span className="truncate">{p.name}</span>
                            <span className="shrink-0 tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                              {p.completed_count}/{p.task_count} done
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section>
                    <h3 className="text-[13px] font-semibold mb-2 flex items-center gap-1.5">
                      <Activity size={14} style={{ color: 'var(--text-tertiary)' }} />
                      Recent tasks ({detailsData.tasks.length})
                    </h3>
                    {detailsData.tasks.length === 0 ? (
                      <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                        No tasks assigned to or created by this user.
                      </p>
                    ) : (
                      <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
                        {detailsData.tasks.map((t, i) => (
                          <div key={t.id} className={`flex items-center gap-2.5 px-3 py-2 text-[12px] ${i > 0 ? 'border-t border-[var(--border-color)]' : ''}`}>
                            <span className="shrink-0 tabular-nums opacity-50">#{t.task_number}</span>
                            <span className="truncate flex-1">{t.title}</span>
                            {t.reminder_count > 0 && (
                              <span className="shrink-0 inline-flex items-center gap-0.5 opacity-70" title={`${t.reminder_count} reminder(s)`}>
                                <Bell size={11} />{t.reminder_count}
                              </span>
                            )}
                            {(t.estimate_deadline || t.end_date) && (
                              <span className="shrink-0 hidden sm:inline" style={{ color: 'var(--text-tertiary)' }}>
                                {t.estimate_deadline || t.end_date}{t.end_time ? ` ${t.end_time}` : ''}
                              </span>
                            )}
                            <span className="shrink-0 rounded px-1.5 py-0.5 border border-[var(--border-color)] bg-[var(--sidebar-hover)]" style={{ color: 'var(--text-secondary)' }}>
                              {t.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {editUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 mav-soft-overlay">
          <div className="w-full max-w-[440px] rounded-2xl border border-[var(--border-color)] glass-surface-strong modal-dialog-animate p-6 space-y-4">
            <h2 className="text-[16px] font-semibold">Edit User</h2>
            <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>{editUser.email}</p>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Name</label>
              <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }} />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Role</label>
              <select value={editRole} onChange={(e) => setEditRole(e.target.value as 'admin' | 'user')} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Storage Limit (GB)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max={editUser ? maxStorageBytesForUser(stats, editUser) / (1024 ** 3) : undefined}
                value={editStorageLimit}
                onChange={(e) => setEditStorageLimit(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]"
                style={{ color: 'var(--text-primary)' }}
              />
              {editUser && stats?.poolCapBytes != null && (
                <p className="text-[11px] mt-1.5 leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                  Max for this user:{' '}
                  <span className="font-medium tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {formatBytes(maxStorageBytesForUser(stats, editUser))}
                  </span>{' '}
                  (pool {formatBytes(stats.poolCapBytes)} − limits assigned to other users). Applies to admins too.
                </p>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>New Password (leave blank to keep)</label>
              <div className="relative">
                <input type={showEditPw ? 'text' : 'password'} value={editPassword} onChange={(e) => setEditPassword(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)] pr-9" style={{ color: 'var(--text-primary)' }} placeholder="••••••••" />
                <button type="button" onClick={() => setShowEditPw(!showEditPw)} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }}>
                  {showEditPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditUser(null)} className="px-4 py-2 rounded-lg text-[13px] font-medium hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>Cancel</button>
              <button type="button" onClick={handleEditSave} disabled={actionLoading === editUser.id} className="px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-[13px] font-medium hover:opacity-90 transition-opacity disabled:opacity-50">
                {actionLoading === editUser.id ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ CREATE USER MODAL ═══ */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 mav-soft-overlay">
          <div className="w-full max-w-[440px] rounded-2xl border border-[var(--border-color)] glass-surface-strong modal-dialog-animate p-6 space-y-4">
            <h2 className="text-[16px] font-semibold">Create User</h2>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Email *</label>
              <input type="email" value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }} placeholder="user@example.com" />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Name</label>
              <input value={createName} onChange={(e) => setCreateName(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }} />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Password *</label>
              <input type="password" value={createPassword} onChange={(e) => setCreatePassword(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }} placeholder="Min. 6 characters" />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Role</label>
              <select value={createRole} onChange={(e) => setCreateRole(e.target.value as 'admin' | 'user')} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[var(--primary)]" style={{ color: 'var(--text-primary)' }}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-lg text-[13px] font-medium hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>Cancel</button>
              <button type="button" onClick={handleCreate} disabled={actionLoading === '__create__'} className="px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-[13px] font-medium hover:opacity-90 transition-opacity disabled:opacity-50">
                {actionLoading === '__create__' ? 'Creating...' : 'Create & Approve'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
