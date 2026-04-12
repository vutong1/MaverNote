'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * `/workspace` without /[owner]/[slug] is not a valid app URL.
 * Redirect to the workspace picker (or user can pick from list).
 */
export default function WorkspaceIndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/workspaces');
  }, [router]);
  return (
    <div className="flex h-screen items-center justify-center" style={{ background: 'var(--background)' }}>
      <div className="flex flex-col items-center gap-4">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
          <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
        </div>
        <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Redirecting…</span>
      </div>
    </div>
  );
}
