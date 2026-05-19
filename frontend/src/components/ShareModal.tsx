'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Check,
  Copy,
  Crown,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  X,
  FileStack,
  UserPlus,
  Trash2,
} from 'lucide-react';
import { api, WorkspaceInviteMemberResult } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import type { CategoryMember, WorkspaceMember } from '@/types';
import AccessLevelPicker from '@/components/AccessLevelPicker';
import type { AccessLevel } from '@/components/AccessLevelPicker';

interface ShareEntry {
  id: string;
  mode: string;
  is_public: number;
}

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  categoryId: string | null;
  categoryName: string;
}

export default function ShareModal({ open, onClose, categoryId, categoryName }: ShareModalProps) {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [shares, setShares] = useState<ShareEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('view');

  // Category member invite state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'viewer' | 'member' | 'admin'>('member');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [members, setMembers] = useState<CategoryMember[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);

  // Workspace member invite state (used when categoryId === null — Master Hub mode)
  const [wsInviteEmail, setWsInviteEmail] = useState('');
  const [wsInviteRole, setWsInviteRole] = useState<'admin' | 'member'>('member');
  const [wsInviting, setWsInviting] = useState(false);
  const [wsInviteError, setWsInviteError] = useState('');
  const [wsPendingLink, setWsPendingLink] = useState('');
  const [wsPendingEmailSent, setWsPendingEmailSent] = useState(false);
  const [wsPendingMessage, setWsPendingMessage] = useState('');
  const [wsCopiedLink, setWsCopiedLink] = useState(false);
  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [wsMembersLoaded, setWsMembersLoaded] = useState(false);

  const loadShares = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const list: ShareEntry[] = categoryId
        ? await api.shares.list({ workspace_id: workspaceId, category_id: categoryId })
        : await api.shares.list({ workspace_id: workspaceId, all_tasks: true });
      setShares(list);
    } catch {
      setShares([]);
    } finally {
      setLoading(false);
    }
  }, [open, categoryId]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const share = await api.shares.create({
        category_id: categoryId,
        scope: 'project',
        mode: accessLevel,
        is_public: true,
        workspace_id: workspaceId,
      });
      setShares((prev) => [
        ...prev.filter((s) => !(s.mode === share.mode && s.is_public === share.is_public)),
        share as ShareEntry,
      ]);
    } catch (err) {
      console.error('Failed to create share:', err);
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.shares.delete(id);
      setShares((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      console.error('Failed to delete share:', err);
    }
  };

  const handleCopy = (shareId: string) => {
    const url = `${window.location.origin}/share/${shareId}`;
    navigator.clipboard.writeText(url);
    setCopiedId(shareId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Load members for this category
  useEffect(() => {
    if (!open || !categoryId) { setMembers([]); setMembersLoaded(false); return; }
    api.categories.listMembers(categoryId)
      .then(data => { setMembers(data); setMembersLoaded(true); })
      .catch(() => setMembersLoaded(true));
  }, [open, categoryId]);

  // Load workspace members when in Master Hub mode (categoryId === null)
  useEffect(() => {
    if (!open || categoryId || !workspaceId) { setWsMembers([]); setWsMembersLoaded(false); return; }
    api.workspaces.listMembers(workspaceId)
      .then(data => { setWsMembers(data); setWsMembersLoaded(true); })
      .catch(() => setWsMembersLoaded(true));
  }, [open, categoryId, workspaceId]);

  const handleWsInvite = async () => {
    if (!wsInviteEmail.trim()) return;
    setWsInviting(true);
    setWsInviteError('');
    setWsPendingLink('');
    setWsPendingEmailSent(false);
    setWsPendingMessage('');
    try {
      const result: WorkspaceInviteMemberResult = await api.workspaces.inviteMember(
        workspaceId,
        wsInviteEmail.trim(),
        wsInviteRole,
      );
      if ('pending_invite' in result && result.pending_invite) {
        setWsPendingLink(result.accept_url ?? '');
        setWsPendingEmailSent(Boolean(result.email_sent));
        setWsPendingMessage(result.message);
        setWsInviteEmail('');
        return;
      }
      if ('success' in result && result.success) {
        setWsPendingLink(result.workspace_url ?? '');
        setWsPendingEmailSent(Boolean(result.email_sent));
        setWsPendingMessage(
          result.email_sent
            ? 'The member was added and an email notification was sent. You can also copy the workspace link:'
            : 'The member was added. Email delivery is not configured or failed, so you can copy the workspace link:'
        );
      }
      setWsInviteEmail('');
      const data = await api.workspaces.listMembers(workspaceId);
      setWsMembers(data);
    } catch (e) {
      setWsInviteError(e instanceof Error ? e.message : 'Failed to invite');
    } finally {
      setWsInviting(false);
    }
  };

  const handleWsChangeRole = async (userId: string, role: string) => {
    try {
      await api.workspaces.updateMember(workspaceId, userId, role);
      setWsMembers(prev => prev.map(m => m.user_id === userId ? { ...m, role: role as WorkspaceMember['role'] } : m));
    } catch (e) {
      console.error('Role change failed', e);
    }
  };

  const handleWsRemoveMember = async (userId: string) => {
    try {
      await api.workspaces.removeMember(workspaceId, userId);
      setWsMembers(prev => prev.filter(m => m.user_id !== userId));
    } catch (e) {
      console.error('Remove failed', e);
    }
  };

  const handleCopyWsLink = () => {
    navigator.clipboard.writeText(wsPendingLink);
    setWsCopiedLink(true);
    setTimeout(() => setWsCopiedLink(false), 2000);
  };

  const handleInvite = async () => {
    if (!inviteEmail.trim() || !categoryId) return;
    setInviting(true);
    setInviteError('');
    try {
      await api.categories.inviteMember(categoryId, inviteEmail.trim(), inviteRole);
      setInviteEmail('');
      // Refresh members list
      const data = await api.categories.listMembers(categoryId);
      setMembers(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to invite';
      setInviteError(msg);
    } finally {
      setInviting(false);
    }
  };

  const handleChangeRole = async (userId: string, role: string) => {
    if (!categoryId) return;
    try {
      await api.categories.updateMember(categoryId, userId, role);
      setMembers(prev => prev.map(m => m.user_id === userId ? { ...m, role: role as CategoryMember['role'] } : m));
    } catch (err) {
      console.error('Failed to change role:', err);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!categoryId) return;
    try {
      await api.categories.removeMember(categoryId, userId);
      setMembers(prev => prev.filter(m => m.user_id !== userId));
    } catch (err) {
      console.error('Failed to remove member:', err);
    }
  };

  if (!open) return null;

  const activeLinks = shares.filter((s) => s.is_public);

  return (
    <div
      className="fixed inset-0 z-[210] overflow-y-auto overscroll-contain"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center px-4 py-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-modal-title"
          className="w-full max-w-[min(480px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong flex flex-col max-h-[min(92dvh,820px)] min-h-0 border border-[var(--border-color)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 shrink-0 border-b border-[var(--border-color)]">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-[var(--primary)] text-white shadow-sm">
                <FileStack size={20} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <h3 id="share-modal-title" className="text-[17px] font-semibold tracking-tight leading-snug" style={{ color: 'var(--text-primary)' }}>
                  Share
                </h3>
                <p className="text-[13px] font-medium truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {categoryName}
                </p>
                <p className="text-[11px] mt-1 uppercase tracking-wider font-medium" style={{ color: 'var(--text-tertiary)' }}>
                  {categoryId ? 'Project' : 'Master Hub'}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="p-2 rounded-xl transition-colors hover:bg-[var(--sidebar-hover)] shrink-0"
              style={{ color: 'var(--text-tertiary)' }}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>

          <div className="px-5 sm:px-6 py-4 overflow-y-auto min-h-0 flex-1 space-y-5">
            {/* ── Workspace member invite (Master Hub mode) ── */}
            {!categoryId && (
              <section>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                  Invite collaborators
                </p>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={wsInviteEmail}
                    onChange={e => { setWsInviteEmail(e.target.value); setWsInviteError(''); setWsPendingLink(''); setWsPendingEmailSent(false); setWsPendingMessage(''); }}
                    onKeyDown={e => { if (e.key === 'Enter') handleWsInvite(); }}
                    placeholder="Add people by email..."
                    className="flex-1 min-w-0 px-3 py-2.5 text-[13px] rounded-xl border outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  />
                  <select
                    value={wsInviteRole}
                    onChange={e => setWsInviteRole(e.target.value as 'admin' | 'member')}
                    className="px-2 py-2 text-[12px] rounded-xl border font-medium cursor-pointer"
                    style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="button"
                    disabled={wsInviting || !wsInviteEmail.trim()}
                    onClick={handleWsInvite}
                    className="btn-apple-primary px-3 py-2.5 text-[12px] shrink-0 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <UserPlus size={14} />
                    {wsInviting ? '…' : 'Invite'}
                  </button>
                </div>
                {wsInviteError && (
                  <p className="text-[12px] mt-1.5" style={{ color: 'var(--danger)' }}>{wsInviteError}</p>
                )}
                {wsPendingLink && (
                  <div className="mt-2 p-3 rounded-xl border" style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)' }}>
                    <p className="text-[12px] mb-2" style={{ color: 'var(--text-secondary)' }}>
                      {wsPendingMessage || (wsPendingEmailSent
                        ? 'Invitation email sent. You can also copy this link:'
                        : 'Email delivery failed or is not configured. Copy this link instead:')}
                    </p>
                    <div className="flex items-center gap-1 rounded-lg border px-2 py-1.5" style={{ borderColor: 'var(--border-color)' }}>
                      <input
                        readOnly
                        value={wsPendingLink}
                        className="flex-1 text-[11px] bg-transparent outline-none truncate min-w-0"
                        style={{ color: 'var(--text-primary)' }}
                      />
                      <button
                        type="button"
                        onClick={handleCopyWsLink}
                        className={`shrink-0 p-1.5 rounded-lg transition-colors ${wsCopiedLink ? 'text-[var(--success)] bg-[rgba(52,199,89,0.12)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                        style={{ color: wsCopiedLink ? undefined : 'var(--text-tertiary)' }}
                      >
                        {wsCopiedLink ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                )}
                <p className="text-[11px] mt-2 leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                  Workspace members get access to all projects and content.
                </p>

                {/* Workspace members list */}
                {wsMembersLoaded && wsMembers.length > 0 && (
                  <div className="mt-3 space-y-1 max-h-[180px] overflow-y-auto">
                    {wsMembers.map(m => (
                      <div key={m.user_id} className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors group">
                        <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[12px] font-semibold text-white" style={{ background: 'var(--primary)' }}>
                          {(m.name || m.email || '?')[0].toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {m.name || 'Unnamed'}
                          </p>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                            {m.email}
                          </p>
                        </div>
                        {m.role === 'owner' ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-md font-medium flex items-center gap-1 shrink-0" style={{ color: 'var(--warning)', background: 'color-mix(in srgb, var(--warning) 10%, transparent)' }}>
                            <Crown size={11} /> Owner
                          </span>
                        ) : (
                          <select
                            value={m.role}
                            onChange={e => handleWsChangeRole(m.user_id, e.target.value)}
                            className="text-[11px] px-2 py-1 rounded-lg border font-medium cursor-pointer"
                            style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                          >
                            <option value="member">Member</option>
                            <option value="admin">Admin</option>
                          </select>
                        )}
                        {m.role !== 'owner' && (
                          <button
                            type="button"
                            onClick={() => handleWsRemoveMember(m.user_id)}
                            className="p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--danger-light)]"
                            style={{ color: 'var(--danger)' }}
                            title="Remove member"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* ── People invite section (Google Docs style) ── */}
            {categoryId && (
              <section>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                  Add people
                </p>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={e => { setInviteEmail(e.target.value); setInviteError(''); }}
                    onKeyDown={e => { if (e.key === 'Enter') handleInvite(); }}
                    placeholder="Add people by email..."
                    className="flex-1 min-w-0 px-3 py-2.5 text-[13px] rounded-xl border outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  />
                  <select
                    value={inviteRole}
                    onChange={e => setInviteRole(e.target.value as 'viewer' | 'member' | 'admin')}
                    className="px-2 py-2 text-[12px] rounded-xl border font-medium cursor-pointer"
                    style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="member">Editor</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="button"
                    disabled={inviting || !inviteEmail.trim()}
                    onClick={handleInvite}
                    className="btn-apple-primary px-3 py-2.5 text-[12px] shrink-0 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <UserPlus size={14} />
                    {inviting ? '...' : 'Invite'}
                  </button>
                </div>
                {inviteError && (
                  <p className="text-[12px] mt-1.5" style={{ color: 'var(--danger)' }}>{inviteError}</p>
                )}

                {/* Members list */}
                {membersLoaded && members.length > 0 && (
                  <div className="mt-3 space-y-1 max-h-[180px] overflow-y-auto">
                    {members.map(m => (
                      <div key={m.user_id} className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors group">
                        <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[12px] font-semibold text-white" style={{ background: 'var(--primary)' }}>
                          {(m.name || m.email || '?')[0].toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {m.name || 'Unnamed'}
                          </p>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                            {m.email}
                          </p>
                        </div>
                        <select
                          value={m.role}
                          onChange={e => handleChangeRole(m.user_id, e.target.value)}
                          className="text-[11px] px-2 py-1 rounded-lg border font-medium cursor-pointer"
                          style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        >
                          <option value="viewer">Viewer</option>
                          <option value="member">Editor</option>
                          <option value="admin">Admin</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.user_id)}
                          className="p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--danger-light)]"
                          style={{ color: 'var(--danger)' }}
                          title="Remove member"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                General access
              </p>
              <div
                className="rounded-xl p-3.5 flex items-start gap-3 border border-[var(--border-color)]"
                style={{ background: 'var(--input-bg)' }}
              >
                <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 bg-[rgba(52,199,89,0.12)]">
                  <Globe size={17} className="text-[var(--success)]" />
                </div>
                <div className="flex-1 min-w-0 pt-0.5">
                  <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Anyone with the link
                  </p>
                  <p className="text-[12px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {accessLevel === 'view'
                      ? 'They can open a read-only dashboard.'
                      : 'They can open the same editor and change tasks.'}
                  </p>
                </div>
                <div className="shrink-0 self-center">
                  <AccessLevelPicker value={accessLevel} onChange={setAccessLevel} />
                </div>
              </div>
            </section>

            {loading ? (
              <div className="flex justify-center py-8">
                <div className="w-6 h-6 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
              </div>
            ) : activeLinks.length > 0 ? (
              <section>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                  Active links ({activeLinks.length})
                </p>
                <div className="space-y-2 max-h-[220px] overflow-y-auto pr-0.5">
                  {activeLinks.map((share) => {
                    const url = `${typeof window !== 'undefined' ? window.location.origin : ''}/share/${share.id}`;
                    const isCopied = copiedId === share.id;
                    return (
                      <div
                        key={share.id}
                        className="group rounded-xl border p-3 transition-colors border-[var(--border-color)] hover:border-[var(--primary)]/25"
                        style={{ background: 'var(--card-bg-solid)' }}
                      >
                        <div className="flex items-center gap-2 mb-2">
                          <span
                            className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-md"
                            style={
                              share.mode === 'edit'
                                ? { background: 'rgba(255,149,0,0.12)', color: 'var(--orange)' }
                                : { background: 'var(--primary-light)', color: 'var(--primary)' }
                            }
                          >
                            {share.mode}
                          </span>
                          <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-tertiary)' }}>
                            <Lock size={10} /> Link
                          </span>
                          <div className="flex-1" />
                          <button
                            type="button"
                            className="text-[11px] font-medium opacity-0 group-hover:opacity-100 transition-opacity"
                            style={{ color: 'var(--danger)' }}
                            onClick={() => handleDelete(share.id)}
                          >
                            Remove
                          </button>
                        </div>
                        <div
                          className="flex items-center gap-1 rounded-lg border px-2 py-1.5"
                          style={{ borderColor: 'var(--border-color)', background: 'var(--input-bg)' }}
                        >
                          <input
                            readOnly
                            value={url}
                            className="flex-1 text-[11px] bg-transparent outline-none truncate min-w-0"
                            style={{ color: 'var(--text-primary)' }}
                          />
                          <button
                            type="button"
                            className={`shrink-0 p-1.5 rounded-lg transition-colors ${
                              isCopied ? 'text-[var(--success)] bg-[rgba(52,199,89,0.12)]' : 'hover:bg-[var(--sidebar-hover)]'
                            }`}
                            style={{ color: isCopied ? undefined : 'var(--text-tertiary)' }}
                            onClick={() => handleCopy(share.id)}
                            title="Copy"
                          >
                            {isCopied ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
                            style={{ color: 'var(--text-tertiary)' }}
                            title="Open"
                          >
                            <ExternalLink size={14} />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>

          <div
            className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 px-5 sm:px-6 py-4 shrink-0 border-t border-[var(--border-color)]"
            style={{ background: 'var(--sidebar-hover)' }}
          >
            <button
              type="button"
              disabled={generating}
              className="flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-semibold rounded-xl transition-colors disabled:opacity-50 hover:bg-[var(--card-bg-solid)]"
              style={{ color: 'var(--primary)' }}
              onClick={handleGenerate}
            >
              <Link2 size={16} />
              {generating ? 'Creating…' : 'Create & copy link'}
            </button>
            <button
              type="button"
              className="btn-apple-primary px-6 py-2.5 text-[13px] w-full sm:w-auto"
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
