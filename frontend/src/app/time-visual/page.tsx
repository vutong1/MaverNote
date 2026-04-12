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
