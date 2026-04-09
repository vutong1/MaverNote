'use client';

import { useState, useEffect, useCallback } from 'react';
import { CategoryMember } from '@/types';
import { api } from '@/lib/api';
import { X, UserPlus, Trash2, Shield, Eye, User } from 'lucide-react';

interface CategoryMembersModalProps {
  open: boolean;
  onClose: () => void;
  categoryId: string;
  categoryName: string;
}

const ROLE_LABELS: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  admin: { label: 'Admin', icon: <Shield size={12} />, color: 'var(--warning)' },
  member: { label: 'Member', icon: <User size={12} />, color: 'var(--primary)' },
  viewer: { label: 'Viewer', icon: <Eye size={12} />, color: 'var(--text-tertiary)' },
};

export default function CategoryMembersModal({ open, onClose, categoryId, categoryName }: CategoryMembersModalProps) {
  const [members, setMembers] = useState<CategoryMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState('');

  const loadMembers = useCallback(async () => {
    if (!categoryId) return;
    setLoading(true);
    try {
      const data = await api.categories.listMembers(categoryId);
      setMembers(data);
    } catch {
      setMembers([]);
    }
    setLoading(false);
  }, [categoryId]);

  useEffect(() => {
    if (open) {
      loadMembers();
      setError('');
      setInviteEmail('');
    }
  }, [open, loadMembers]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setError('');
    try {
      await api.categories.inviteMember(categoryId, inviteEmail.trim(), inviteRole);
      setInviteEmail('');
      await loadMembers();
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to invite member');
    }
    setInviting(false);
  };

  const handleChangeRole = async (userId: string, role: string) => {
    try {
      await api.categories.updateMember(categoryId, userId, role);
      await loadMembers();
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to change role');
    }
  };

  const handleRemove = async (userId: string) => {
    try {
      await api.categories.removeMember(categoryId, userId);
      await loadMembers();
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to remove member');
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[220] overflow-y-auto overscroll-contain fade-in"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center px-3 py-4 sm:px-4">
        <div
          className="w-full sm:w-[480px] max-w-[min(480px,calc(100vw-1.5rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong max-h-[min(80dvh,640px)] flex flex-col min-h-0"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-color)] shrink-0">
            <div>
              <h3 className="text-[15px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.015em' }}>Project Members</h3>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>{categoryName}</p>
            </div>
            <button type="button" onClick={onClose} className="p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors">
              <X size={16} style={{ color: 'var(--text-tertiary)' }} />
            </button>
          </div>

          {/* Invite form */}
          <form onSubmit={handleInvite} className="px-6 py-4 border-b border-[var(--border-color)] shrink-0">
            <div className="flex gap-2">
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Email to invite..."
                className="flex-1 px-3 py-2 text-[13px] rounded-xl focus:outline-none focus:ring-2 transition-all"
                style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)', color: 'var(--text-primary)' }}
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member' | 'viewer')}
                className="px-2 py-2 text-[12px] rounded-xl"
                style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)', color: 'var(--text-primary)' }}
              >
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                type="submit"
                disabled={inviting || !inviteEmail.trim()}
                className="btn-apple-primary px-3 py-2 text-[12px] flex items-center gap-1.5"
              >
                <UserPlus size={14} />
                {inviting ? '...' : 'Invite'}
              </button>
            </div>
            {error && (
              <p className="text-[11px] mt-2" style={{ color: 'var(--danger)' }}>{error}</p>
            )}
          </form>

          {/* Members list */}
          <div className="flex-1 overflow-y-auto px-6 py-3 min-h-0">
            {loading ? (
              <p className="text-[12px] text-center py-6" style={{ color: 'var(--text-tertiary)' }}>Loading...</p>
            ) : members.length === 0 ? (
              <p className="text-[12px] text-center py-6" style={{ color: 'var(--text-tertiary)' }}>
                No project-level members yet. Invite someone above.
              </p>
            ) : (
              <div className="space-y-1">
                {members.map((m) => {
                  const roleInfo = ROLE_LABELS[m.role] || ROLE_LABELS.member;
                  return (
                    <div
                      key={m.user_id}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors"
                    >
                      <span
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[12px] font-bold flex-shrink-0"
                        style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                      >
                        {(m.name || m.email || '?')[0]?.toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                          {m.name || 'Unnamed'}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                          {m.email}
                        </div>
                      </div>
                      <select
                        value={m.role}
                        onChange={(e) => handleChangeRole(m.user_id, e.target.value)}
                        className="px-2 py-1 text-[11px] rounded-lg"
                        style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)', color: roleInfo.color }}
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemove(m.user_id)}
                        className="p-1.5 hover:bg-[rgba(255,59,48,0.08)] rounded-lg transition-colors"
                        title="Remove member"
                      >
                        <Trash2 size={14} style={{ color: 'var(--danger)' }} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer info */}
          <div className="px-6 py-3 border-t border-[var(--border-color)] shrink-0">
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              Project members can only see this project. Workspace members can see all projects.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
