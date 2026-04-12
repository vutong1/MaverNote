'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clock } from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import TimeVisualView from '@/components/TimeVisualView';
import { api } from '@/lib/api';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import { useEntityChangeListener } from '@/lib/use-entity-change';
import { Task } from '@/types';

function TimeVisualInner() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    if (!workspaceId) {
      setTasks([]);
      setLoading(false);
      return;
    }
    try {
      const list = await api.tasks.list(workspaceId, { limit: '500', status_ne: 'Completed' });
      setTasks(list);
    } catch (err) {
      console.error('Failed to load tasks:', err);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'task' || msg.entity_type === 'category') loadData();
  });

  if (!workspaceId || !userId) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--background)' }}>
        <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
          {!workspaceId ? 'Select a workspace to use Time Visual.' : 'Sign in to sync your schedule.'}
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </div>
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Loading Time Visual…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--background)' }}>
      <header
        className="shrink-0 border-b border-[var(--border-color)] px-4 sm:px-5 py-3 flex items-center gap-3 flex-wrap"
        style={{
          background: 'var(--header-bg)',
          backdropFilter: 'var(--vibrancy)',
          WebkitBackdropFilter: 'var(--vibrancy)',
        }}
      >
        <Link
          href={getWorkspaceUrl(currentWorkspace, user)}
          className="flex items-center justify-center rounded-xl p-2 hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title="Back to tasks"
          aria-label="Back to tasks"
        >
          <ArrowLeft size={18} />
        </Link>
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={18} className="shrink-0" style={{ color: 'var(--primary)' }} aria-hidden />
          <h1 className="text-[15px] sm:text-[16px] font-bold tracking-tight truncate" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
            Time Visual
          </h1>
        </div>
        <span className="text-[11px] sm:text-[12px] font-medium hidden sm:inline" style={{ color: 'var(--text-tertiary)' }}>
          8h work · 8h rest · 8h life
        </span>
      </header>
      <TimeVisualView tasks={tasks} workspaceId={workspaceId} userId={userId} />
    </div>
  );
}

export default function TimeVisualPage() {
  return (
    <AuthGuard>
      <TimeVisualInner />
    </AuthGuard>
  );
}
