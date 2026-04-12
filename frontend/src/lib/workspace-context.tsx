'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { api } from './api';
import { useAuth } from './auth-context';
import { useWs } from './ws-context';
import type { Workspace } from '@/types';

const LAST_WORKSPACE_KEY = 'maver_last_workspace_id';

interface WorkspaceContextValue {
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  loading: boolean;
  switchWorkspace: (workspace: Workspace) => void;
  refreshWorkspaces: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue>({
  workspaces: [],
  currentWorkspace: null,
  loading: true,
  switchWorkspace: () => {},
  refreshWorkspaces: async () => {},
});

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { send, status: wsStatus } = useWs();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchedRef = useRef(false);
  const prevWsId = useRef<string | null>(null);

  // Subscribe to workspace changes via WebSocket
  useEffect(() => {
    if (wsStatus !== 'connected') return;
    const wsId = currentWorkspace?.id ?? null;
    if (prevWsId.current && prevWsId.current !== wsId) {
      send({ type: 'workspace-unsubscribe', workspace_id: prevWsId.current });
    }
    if (wsId) {
      send({ type: 'workspace-subscribe', workspace_id: wsId });
    }
    prevWsId.current = wsId;
  }, [currentWorkspace?.id, wsStatus, send]);

  const fetchWorkspaces = useCallback(async () => {
    try {
      const list = await api.workspaces.list();
      setWorkspaces(list);

      // Auto-select: prefer lastUsed if still in list, else first
      const lastId = typeof window !== 'undefined'
        ? localStorage.getItem(LAST_WORKSPACE_KEY)
        : null;
      const restored = lastId ? list.find(w => w.id === lastId) : null;
      const selected = restored ?? list[0] ?? null;
      setCurrentWorkspace(selected);
      if (selected) {
        localStorage.setItem(LAST_WORKSPACE_KEY, selected.id);
      }
    } catch (err: unknown) {
      // Silently swallow 401/403 (user not logged in yet) but log other errors
      // so network issues and server errors are visible in the console.
      const status = (err as { httpStatus?: number })?.httpStatus;
      if (status !== 401 && status !== 403) {
        console.error('[workspace] Failed to fetch workspaces:', err);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setWorkspaces([]);
      setCurrentWorkspace(null);
      setLoading(false);
      fetchedRef.current = false;
      return;
    }
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    setLoading(true);
    fetchWorkspaces();
  }, [user, fetchWorkspaces]);

  const switchWorkspace = useCallback((workspace: Workspace) => {
    setCurrentWorkspace(workspace);
    if (typeof window !== 'undefined') {
      localStorage.setItem(LAST_WORKSPACE_KEY, workspace.id);
    }
  }, []);

  const refreshingRef = useRef(false);

  const refreshWorkspaces = useCallback(async () => {
    if (refreshingRef.current) return; // Prevent concurrent refreshes
    refreshingRef.current = true;
    fetchedRef.current = false;
    try {
      await fetchWorkspaces();
    } finally {
      fetchedRef.current = true;
      refreshingRef.current = false;
    }
  }, [fetchWorkspaces]);

  return (
    <WorkspaceContext.Provider value={{ workspaces, currentWorkspace, loading, switchWorkspace, refreshWorkspaces }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  return useContext(WorkspaceContext);
}

/**
 * Build the URL for a workspace page given the owner's slug and the workspace slug.
 * Falls back to /workspaces if slug data is not yet available.
 */
export function getWorkspaceUrl(workspace: Workspace | null, user: import('@/types').User | null): string {
  if (!workspace?.slug || !user?.slug) return '/workspaces';
  return `/workspace/${user.slug}/${workspace.slug}`;
}
