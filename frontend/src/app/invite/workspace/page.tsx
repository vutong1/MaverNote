'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { WorkspaceInvitePreview } from '@/lib/api';
import { LogIn, Loader2 } from 'lucide-react';

function InviteWorkspaceInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const { user, loading: authLoading } = useAuth();
  const { refreshWorkspaces, switchWorkspace } = useWorkspace();

  const [preview, setPreview] = useState<WorkspaceInvitePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const returnTo = token
    ? `/invite/workspace?token=${encodeURIComponent(token)}`
    : '/invite/workspace';

  useEffect(() => {
    if (!token) {
      setLoadError('Invite link is missing the token.');
      return;
    }
    let cancelled = false;
    setLoadError(null);
    api.workspaces
      .invitePreview(token)
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch(() => {
        if (!cancelled) setLoadError('This invite is invalid or has expired.');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleAccept() {
    if (!token || !user) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const { workspace_id } = await api.workspaces.acceptInvite(token);
      await refreshWorkspaces();
      const ws = await api.workspaces.get(workspace_id);
      switchWorkspace(ws);
      router.replace(getWorkspaceUrl(ws, user));
    } catch (e) {
      setAcceptError(e instanceof Error ? e.message : 'Could not accept invite.');
    } finally {
      setAccepting(false);
    }
  }

  if (!token) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-4" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
        <p className="text-[14px] text-center" style={{ color: 'var(--text-secondary)' }}>Invalid invite link.</p>
        <Link href="/workspaces" className="mt-4 text-[14px] font-medium text-[var(--primary)] hover:underline">Go to workspaces</Link>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-4" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
        <p className="text-[14px] text-center max-w-md" style={{ color: 'var(--text-secondary)' }}>{loadError}</p>
        <Link href="/login" className="mt-4 text-[14px] font-medium text-[var(--primary)] hover:underline">Sign in</Link>
      </div>
    );
  }

  if (!preview && !loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--background)' }}>
        <Loader2 className="animate-spin text-[var(--primary)]" size={28} />
      </div>
    );
  }

  if (!preview) return null;

  const loginHref = `/login?returnTo=${encodeURIComponent(returnTo)}`;
  const registerHref = `/register?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-12" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
      <div className="w-full max-w-[420px] rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-8 space-y-4" style={{ boxShadow: '0 2px 8px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}>
        <h1 className="text-[20px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>Workspace invitation</h1>
        <p className="text-[14px]" style={{ color: 'var(--text-secondary)' }}>
          You&apos;re invited to join <strong style={{ color: 'var(--text-primary)' }}>{preview.workspace_name}</strong>.
        </p>
        <p className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
          This invite is for <span className="font-mono">{preview.email_hint}</span>. Sign in with that email to accept.
        </p>

        {authLoading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="animate-spin text-[var(--primary)]" size={24} />
          </div>
        ) : user ? (
          <div className="space-y-3 pt-2">
            <button
              type="button"
              disabled={accepting}
              onClick={handleAccept}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] text-white font-medium text-[14px] py-2.5 hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {accepting ? <Loader2 size={16} className="animate-spin" /> : null}
              {accepting ? 'Joining…' : 'Join workspace'}
            </button>
            {acceptError && (
              <p className="text-[13px] text-red-600 dark:text-red-400">{acceptError}</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2 pt-2">
            <Link
              href={loginHref}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] text-white font-medium text-[14px] py-2.5 hover:opacity-90 transition-opacity"
            >
              <LogIn size={16} />
              Sign in to accept
            </Link>
            <Link href={registerHref} className="w-full text-center text-[14px] font-medium text-[var(--primary)] hover:underline py-2">
              Create an account
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function InviteWorkspacePage() {
  return (
    <Suspense
      fallback={(
        <div className="min-h-screen flex items-center justify-center bg-[var(--background)]">
          <Loader2 className="animate-spin text-[var(--primary)]" size={28} />
        </div>
      )}
    >
      <InviteWorkspaceInner />
    </Suspense>
  );
}
