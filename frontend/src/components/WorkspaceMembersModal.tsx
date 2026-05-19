'use client';

import { useState, useEffect, useCallback } from 'react';
import { X, UserPlus, Trash2, Copy, Check, Users, Crown } from 'lucide-react';
import { api, WorkspaceInviteMemberResult } from '@/lib/api';
import type { WorkspaceMember } from '@/types';

interface WorkspaceMembersModalProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName: string;
}

export default function WorkspaceMembersModal({
  open,
  onClose,
  workspaceId,
  workspaceName,
}: WorkspaceMembersModalProps) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [pendingLink, setPendingLink] = useState('');
  const [pendingEmailSent, setPendingEmailSent] = useState(false);
  const [pendingMessage, setPendingMessage] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const load = useCallback(async () => {
    if (!open || !workspaceId) return;
    setLoading(true);
    try {
      setMembers(await api.workspaces.listMembers(workspaceId));
    } catch {
      setMembers([]);
    } finally {
      setLoading(false);
    }
  }, [open, workspaceId]);

  useEffect(() => { load(); }, [load]);

  const handleInvite = async () => {
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setInviteError('');
    setPendingLink('');
    setPendingEmailSent(false);
    setPendingMessage('');
    try {
      const result: WorkspaceInviteMemberResult = await api.workspaces.inviteMember(
        workspaceId,
        inviteEmail.trim(),
        inviteRole,
      );
      if ('pending_invite' in result && result.pending_invite) {
        setPendingLink(result.accept_url ?? '');
        setPendingEmailSent(Boolean(result.email_sent));
        setPendingMessage(result.message);
        setInviteEmail('');
        return;
      }
      if ('success' in result && result.success) {
        setPendingLink(result.workspace_url ?? '');
        setPendingEmailSent(Boolean(result.email_sent));
        setPendingMessage(
          result.email_sent
            ? 'The member was added and an email notification was sent. You can also copy the workspace link:'
            : 'The member was added. Email delivery is not configured or failed, so you can copy the workspace link:'
        );
      }
      setInviteEmail('');
      await load();
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Failed to invite');
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (userId: string) => {
    try {
      await api.workspaces.removeMember(workspaceId, userId);
      setMembers(prev => prev.filter(m => m.user_id !== userId));
    } catch (e) {
      console.error('Remove failed', e);
    }
  };

  const handleChangeRole = async (userId: string, role: string) => {
    try {
      await api.workspaces.updateMember(workspaceId, userId, role);
      setMembers(prev =>
        prev.map(m => m.user_id === userId ? { ...m, role: role as WorkspaceMember['role'] } : m),
      );
    } catch (e) {
      console.error('Role change failed', e);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(pendingLink);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[220] overflow-y-auto overscroll-contain"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center px-4 py-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ws-members-title"
          className="w-full max-w-[min(480px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong flex flex-col max-h-[min(92dvh,680px)] min-h-0 border border-[var(--border-color)]"
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 shrink-0 border-b border-[var(--border-color)]">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-[var(--primary)] text-white shadow-sm">
                <Users size={20} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <h3
                  id="ws-members-title"
                  className="text-[17px] font-semibold tracking-tight leading-snug"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Workspace Members
                </h3>
                <p className="text-[13px] font-medium truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {workspaceName}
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

          {/* Body */}
          <div className="px-5 py-4 overflow-y-auto min-h-0 flex-1 space-y-5">
            {/* Invite section */}
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                Invite collaborator
              </p>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={e => { setInviteEmail(e.target.value); setInviteError(''); setPendingLink(''); setPendingEmailSent(false); setPendingMessage(''); }}
                  onKeyDown={e => { if (e.key === 'Enter') handleInvite(); }}
                  placeholder="Email address..."
                  className="flex-1 min-w-0 px-3 py-2.5 text-[13px] rounded-xl border outline-none focus:ring-2 focus:ring-[var(--primary)]"
                  style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                />
                <select
                  value={inviteRole}
                  onChange={e => setInviteRole(e.target.value as 'admin' | 'member')}
                  className="px-2 py-2 text-[12px] rounded-xl border font-medium cursor-pointer"
                  style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="button"
                  disabled={inviting || !inviteEmail.trim()}
                  onClick={handleInvite}
                  className="btn-apple-primary px-3 py-2.5 text-[12px] shrink-0 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <UserPlus size={14} />
                  {inviting ? '…' : 'Invite'}
                </button>
              </div>
              {inviteError && (
                <p className="text-[12px] mt-1.5" style={{ color: 'var(--danger)' }}>{inviteError}</p>
              )}
              {pendingLink && (
                <div
                  className="mt-2 p-3 rounded-xl border"
                  style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)' }}
                >
                  <p className="text-[12px] mb-2" style={{ color: 'var(--text-secondary)' }}>
                    {pendingMessage || (pendingEmailSent
                      ? 'Invitation email sent. You can also copy this link:'
                      : 'Email delivery failed or is not configured. Copy this link instead:')}
                  </p>
                  <div className="flex items-center gap-2 rounded-lg border px-2 py-1.5" style={{ borderColor: 'var(--border-color)' }}>
                    <input
                      readOnly
                      value={pendingLink}
                      className="flex-1 text-[11px] bg-transparent outline-none truncate min-w-0"
                      style={{ color: 'var(--text-primary)' }}
                    />
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className={`shrink-0 p-1.5 rounded-lg transition-colors flex items-center gap-1 text-[11px] font-medium ${copiedLink ? 'text-[var(--success)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                      style={{ color: copiedLink ? undefined : 'var(--text-tertiary)' }}
                    >
                      {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                      {copiedLink ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
              <p className="text-[11px] mt-2 leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                Workspace members can access all projects and content in this workspace.
              </p>
            </section>

            {/* Members list */}
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                Members ({members.length})
              </p>
              {loading ? (
                <div className="flex justify-center py-6">
                  <div className="w-5 h-5 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
                </div>
              ) : (
                <div className="space-y-1 max-h-[280px] overflow-y-auto">
                  {members.map(m => (
                    <div
                      key={m.user_id}
                      className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors group"
                    >
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[12px] font-semibold text-white"
                        style={{ background: 'var(--primary)' }}
                      >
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
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-md font-medium flex items-center gap-1 shrink-0"
                          style={{ color: 'var(--warning)', background: 'color-mix(in srgb, var(--warning) 10%, transparent)' }}
                        >
                          <Crown size={11} /> Owner
                        </span>
                      ) : (
                        <select
                          value={m.role}
                          onChange={e => handleChangeRole(m.user_id, e.target.value)}
                          className="text-[11px] px-2 py-1 rounded-lg border font-medium cursor-pointer shrink-0"
                          style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      )}
                      {m.role !== 'owner' && (
                        <button
                          type="button"
                          onClick={() => handleRemove(m.user_id)}
                          className="p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--danger-light)] shrink-0"
                          style={{ color: 'var(--danger)' }}
                          title="Remove member"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                  {members.length === 0 && (
                    <p className="text-[13px] text-center py-4" style={{ color: 'var(--text-tertiary)' }}>
                      No members yet. Invite someone above.
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Footer */}
          <div
            className="flex justify-end px-5 py-4 shrink-0 border-t border-[var(--border-color)]"
            style={{ background: 'var(--sidebar-hover)' }}
          >
            <button
              type="button"
              className="btn-apple-primary px-6 py-2.5 text-[13px]"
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
