'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Workspace } from '@/types';
import { Plus, Settings, LogOut, Trash2, Users, RefreshCw } from 'lucide-react';

const WORKSPACE_COLORS = [
  '#007aff', '#34c759', '#ff9500', '#ff3b30', '#af52de',
  '#5ac8fa', '#ffcc00', '#ff6b6b', '#4ecdc4', '#45b7d1',
];

export default function WorkspacesPage() {
  const { user, logout } = useAuth();
  const { workspaces, currentWorkspace, switchWorkspace, refreshWorkspaces } = useWorkspace();
  const router = useRouter();

  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newColor, setNewColor] = useState(WORKSPACE_COLORS[0]);
  const [error, setError] = useState('');

  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Members panel
  const [membersWsId, setMembersWsId] = useState<string | null>(null);
  const [members, setMembers] = useState<import('@/types').WorkspaceMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');

  useEffect(() => {
    if (!user) router.replace('/login');
  }, [user, router]);

  const loadMembers = useCallback(async (wsId: string) => {
    setMembersLoading(true);
    try {
      const data = await api.workspaces.listMembers(wsId);
      setMembers(data);
    } catch {
      setMembers([]);
    } finally {
      setMembersLoading(false);
    }
  }, []);

  async function handleCreate() {
    if (!newName.trim()) { setError('Workspace name is required'); return; }
    setCreating(true);
    setError('');
    try {
      const ws = await api.workspaces.create({ name: newName.trim(), description: newDesc.trim(), color: newColor });
      await refreshWorkspaces();
      switchWorkspace(ws);
      router.push('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create workspace');
    } finally {
      setCreating(false);
    }
  }

  async function handleSelect(ws: Workspace) {
    switchWorkspace(ws);
    router.push('/');
  }

  async function handleSaveEdit() {
    if (!editId || !editName.trim()) return;
    setEditSaving(true);
    try {
      await api.workspaces.update(editId, { name: editName.trim(), description: editDesc, color: editColor });
      await refreshWorkspaces();
      setEditId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save changes');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await api.workspaces.delete(deleteId);
      await refreshWorkspaces();
      setDeleteId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete workspace');
    } finally {
      setDeleting(false);
    }
  }

  async function handleInvite() {
    if (!membersWsId || !inviteEmail.trim()) return;
    setInviting(true);
    setInviteError('');
    try {
      await api.workspaces.inviteMember(membersWsId, inviteEmail.trim(), inviteRole);
      setInviteEmail('');
      await loadMembers(membersWsId);
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Failed to invite member');
    } finally {
      setInviting(false);
    }
  }

  async function handleRemoveMember(wsId: string, userId: string) {
    try {
      await api.workspaces.removeMember(wsId, userId);
      await loadMembers(wsId);
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Failed to remove member');
    }
  }

  if (!user) return null;

  const membersWs = workspaces.find(w => w.id === membersWsId);

  return (
    <div className="min-h-screen flex flex-col items-center justify-start pt-16 pb-24 px-4"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      <div className="w-full max-w-2xl">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Workspaces</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Select a workspace to continue
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { refreshWorkspaces(); }}
              className="p-2 rounded-lg hover:bg-[var(--bg-hover)] transition"
              title="Refresh"
            >
              <RefreshCw size={16} />
            </button>
            <button
              onClick={() => logout()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm hover:bg-[var(--bg-hover)] transition"
            >
              <LogOut size={14} />
              Sign out
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg text-sm bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Workspace list */}
        <div className="space-y-2 mb-4">
          {workspaces.map(ws => (
            <div
              key={ws.id}
              className="group relative flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition hover:shadow-sm"
              style={{
                background: 'var(--bg-card)',
                borderColor: currentWorkspace?.id === ws.id ? ws.color : 'var(--border-light)',
                boxShadow: currentWorkspace?.id === ws.id ? `0 0 0 2px ${ws.color}22` : undefined,
              }}
              onClick={() => handleSelect(ws)}
            >
              {/* Color dot / icon */}
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white font-bold text-base select-none"
                style={{ background: ws.color }}
              >
                {ws.name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm truncate">{ws.name}</div>
                {ws.description && (
                  <div className="text-xs truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    {ws.description}
                  </div>
                )}
                <div className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  {ws.role ?? 'member'} · {ws.member_count ?? 1} member{(ws.member_count ?? 1) !== 1 ? 's' : ''}
                </div>
              </div>
              {/* Action buttons */}
              <div
                className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition"
                onClick={e => e.stopPropagation()}
              >
                {(ws.role === 'owner' || ws.role === 'admin') && (
                  <>
                    <button
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition"
                      title="Members"
                      onClick={() => { setMembersWsId(ws.id); loadMembers(ws.id); }}
                    >
                      <Users size={14} />
                    </button>
                    <button
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition"
                      title="Settings"
                      onClick={() => {
                        setEditId(ws.id);
                        setEditName(ws.name);
                        setEditDesc(ws.description);
                        setEditColor(ws.color);
                      }}
                    >
                      <Settings size={14} />
                    </button>
                  </>
                )}
                {ws.role === 'owner' && (
                  <button
                    className="p-1.5 rounded-lg hover:bg-red-100 hover:text-red-600 transition"
                    title="Delete workspace"
                    onClick={() => setDeleteId(ws.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Create workspace button */}
        <button
          className="w-full flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed text-sm font-medium transition hover:border-[var(--primary)] hover:text-[var(--primary)]"
          style={{ borderColor: 'var(--border-light)', color: 'var(--text-secondary)' }}
          onClick={() => setShowCreate(true)}
        >
          <Plus size={16} />
          New workspace
        </button>
      </div>

      {/* ── Create workspace modal ── */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowCreate(false)}>
          <div className="w-full max-w-md rounded-2xl p-6 shadow-2xl" style={{ background: 'var(--bg-card)' }} onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-4">Create workspace</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Name *</label>
                <input
                  className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  placeholder="My workspace"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleCreate()}
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Description</label>
                <input
                  className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  placeholder="Optional description"
                  value={newDesc}
                  onChange={e => setNewDesc(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Color</label>
                <div className="flex gap-2 flex-wrap">
                  {WORKSPACE_COLORS.map(c => (
                    <button
                      key={c}
                      className="w-6 h-6 rounded-full transition"
                      style={{
                        background: c,
                        outline: newColor === c ? `3px solid ${c}` : undefined,
                        outlineOffset: '2px',
                      }}
                      onClick={() => setNewColor(c)}
                    />
                  ))}
                </div>
              </div>
            </div>
            {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
            <div className="flex justify-end gap-2 mt-5">
              <button
                className="px-4 py-2 text-sm rounded-lg hover:bg-[var(--bg-hover)] transition"
                onClick={() => { setShowCreate(false); setError(''); }}
              >
                Cancel
              </button>
              <button
                className="px-4 py-2 text-sm rounded-lg font-medium text-white transition"
                style={{ background: newColor }}
                disabled={creating}
                onClick={handleCreate}
              >
                {creating ? 'Creating…' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit workspace modal ── */}
      {editId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setEditId(null)}>
          <div className="w-full max-w-md rounded-2xl p-6 shadow-2xl" style={{ background: 'var(--bg-card)' }} onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-4">Edit workspace</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Name</label>
                <input
                  className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Description</label>
                <input
                  className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  value={editDesc}
                  onChange={e => setEditDesc(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Color</label>
                <div className="flex gap-2 flex-wrap">
                  {WORKSPACE_COLORS.map(c => (
                    <button
                      key={c}
                      className="w-6 h-6 rounded-full transition"
                      style={{ background: c, outline: editColor === c ? `3px solid ${c}` : undefined, outlineOffset: '2px' }}
                      onClick={() => setEditColor(c)}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button className="px-4 py-2 text-sm rounded-lg hover:bg-[var(--bg-hover)] transition" onClick={() => setEditId(null)}>Cancel</button>
              <button
                className="px-4 py-2 text-sm rounded-lg font-medium text-white transition"
                style={{ background: editColor }}
                disabled={editSaving}
                onClick={handleSaveEdit}
              >
                {editSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete confirm modal ── */}
      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setDeleteId(null)}>
          <div className="w-full max-w-sm rounded-2xl p-6 shadow-2xl" style={{ background: 'var(--bg-card)' }} onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-2">Delete workspace?</h2>
            <p className="text-sm mb-5" style={{ color: 'var(--text-secondary)' }}>
              This will permanently delete all tasks, categories, and documents in this workspace. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button className="px-4 py-2 text-sm rounded-lg hover:bg-[var(--bg-hover)] transition" onClick={() => setDeleteId(null)}>Cancel</button>
              <button
                className="px-4 py-2 text-sm rounded-lg font-medium text-white bg-red-500 hover:bg-red-600 transition"
                disabled={deleting}
                onClick={handleDelete}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Members panel ── */}
      {membersWsId && membersWs && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setMembersWsId(null)}>
          <div className="w-full max-w-md rounded-2xl p-6 shadow-2xl max-h-[80vh] flex flex-col" style={{ background: 'var(--bg-card)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Members — {membersWs.name}</h2>
              <button className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition" onClick={() => setMembersWsId(null)}>✕</button>
            </div>

            {/* Invite form */}
            {(membersWs.role === 'owner' || membersWs.role === 'admin') && (
              <div className="flex gap-2 mb-4">
                <input
                  className="flex-1 px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  placeholder="Email address"
                  value={inviteEmail}
                  onChange={e => setInviteEmail(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleInvite()}
                />
                <select
                  className="px-2 py-2 rounded-lg border text-sm outline-none bg-transparent"
                  style={{ borderColor: 'var(--border)' }}
                  value={inviteRole}
                  onChange={e => setInviteRole(e.target.value as 'member' | 'admin')}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  className="px-3 py-2 rounded-lg text-sm font-medium text-white transition"
                  style={{ background: 'var(--primary)' }}
                  disabled={inviting}
                  onClick={handleInvite}
                >
                  {inviting ? '…' : 'Invite'}
                </button>
              </div>
            )}
            {inviteError && <p className="text-xs text-red-500 mb-2">{inviteError}</p>}

            {/* Members list */}
            <div className="overflow-y-auto flex-1 space-y-1">
              {membersLoading ? (
                <div className="text-sm text-center py-4" style={{ color: 'var(--text-secondary)' }}>Loading…</div>
              ) : members.map(m => (
                <div key={m.user_id} className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-[var(--bg-hover)] transition">
                  <div>
                    <div className="text-sm font-medium">{m.name || m.email}</div>
                    <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{m.email} · {m.role}</div>
                  </div>
                  {membersWs.role === 'owner' && m.user_id !== user?.id && (
                    <button
                      className="p-1.5 rounded hover:bg-red-100 hover:text-red-600 transition"
                      onClick={() => handleRemoveMember(membersWsId, m.user_id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
