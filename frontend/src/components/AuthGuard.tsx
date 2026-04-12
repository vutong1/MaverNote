'use client';

import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { useRouter, usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

interface AuthGuardProps {
  children: ReactNode;
  /** When true, skip the workspace-selection redirect (e.g. on /workspaces itself). */
  skipWorkspaceCheck?: boolean;
}

// Routes that are accessible without a workspace selected
const WORKSPACE_EXEMPT_PATHS = ['/workspaces', '/'];

export default function AuthGuard({ children, skipWorkspaceCheck = false }: AuthGuardProps) {
  const { user, loading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    if (skipWorkspaceCheck) return;
    if (wsLoading) return;
    if (!currentWorkspace && !WORKSPACE_EXEMPT_PATHS.includes(pathname)) {
      router.replace('/workspaces');
    }
  }, [loading, wsLoading, user, currentWorkspace, router, skipWorkspaceCheck, pathname]);

  if (loading || wsLoading) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </div>
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Loading MaverNote...</span>
        </div>
      </div>
    );
  }

  if (!user) return null;
  if (!skipWorkspaceCheck && !currentWorkspace) return null;

  return <>{children}</>;
}

