'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Link2, Loader2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import type { Category } from '@/types';

type ActiveSync = Awaited<ReturnType<typeof api.projectSyncs.list>>[number];

interface Props {
  /** Current project (category) id. Menu is hidden if null. */
  categoryId: string | null;
}

export default function SyncWorkspaceMenu({ categoryId }: Props) {
  const { workspaces, currentWorkspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [activeSyncs, setActiveSyncs] = useState<ActiveSync[]>([]);
  const [syncsLoading, setSyncsLoading] = useState(false);
  const [expandedWsId, setExpandedWsId] = useState<string | null>(null);
  const [wsCategories, setWsCategories] = useState<Record<string, Category[]>>({});
  const [wsLoading, setWsLoading] = useState<Record<string, boolean>>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  const loadSyncs = useCallback(async () => {
    if (!categoryId) return;
    setSyncsLoading(true);
    try {
      const list = await api.projectSyncs.list(categoryId);
      setActiveSyncs(list);
    } catch (err) {
      console.error('[sync-menu] load syncs failed:', err);
    } finally {
      setSyncsLoading(false);
    }
  }, [categoryId]);

  useEffect(() => {
    if (categoryId) loadSyncs();
    else setActiveSyncs([]);
  }, [categoryId, loadSyncs]);

  // Close on outside click — checks both trigger and portal
  useEffect(() => {
    if (!open) return;
    const handler = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      if (target.closest?.('[data-sync-menu]')) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [open]);

  const loadWsCategories = useCallback(async (wsId: string) => {
    if (wsCategories[wsId]) return;
    setWsLoading(prev => ({ ...prev, [wsId]: true }));
    try {
      const cats = await api.categories.list(wsId);
      setWsCategories(prev => ({ ...prev, [wsId]: cats.filter(c => c.type === 'project') }));
    } catch (err) {
      console.error('[sync-menu] load categories failed:', err);
      setWsCategories(prev => ({ ...prev, [wsId]: [] }));
    } finally {
      setWsLoading(prev => ({ ...prev, [wsId]: false }));
    }
  }, [wsCategories]);

  const handleExpandWs = (wsId: string) => {
    setExpandedWsId(wsId);
    loadWsCategories(wsId);
  };

  const handleToggleSync = async (partnerCategoryId: string) => {
    if (!categoryId) return;
    setError('');
    setPendingId(partnerCategoryId);
    try {
      const existing = activeSyncs.find(s => s.partner_category_id === partnerCategoryId);
      if (existing) {
        await api.projectSyncs.delete(existing.id);
      } else {
        await api.projectSyncs.create(categoryId, partnerCategoryId);
      }
      await loadSyncs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update sync');
    } finally {
      setPendingId(null);
    }
  };

  if (!categoryId || !currentWorkspace) return null;

  const otherWorkspaces = workspaces.filter(w => w.id !== currentWorkspace.id);
  const activePartnerIds = new Set(activeSyncs.map(s => s.partner_category_id));

  const dropdownPos = (() => {
    const rect = rootRef.current?.querySelector('button')?.getBoundingClientRect();
    if (!rect) return { top: 60, right: 16 };
    return { top: rect.bottom + 6, right: window.innerWidth - rect.right };
  })();

  return (
    <div ref={rootRef} className="relative hidden sm:flex">
      <button
        type="button"
        className="flex items-center gap-1.5 btn-apple-secondary text-[12px] px-4 py-[7px] relative"
        onClick={() => setOpen(v => !v)}
        title="Sync this project with another workspace"
      >
        <Link2 size={13} />
        Sync
        {activeSyncs.length > 0 && (
          <span
            className="ml-0.5 inline-flex items-center justify-center text-[10px] font-bold rounded-full px-1.5 min-w-[18px] h-[18px] tabular-nums"
            style={{ background: 'var(--primary)', color: 'white' }}
          >
            {activeSyncs.length}
          </span>
        )}
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          data-sync-menu
          className="fixed z-[200] w-[300px] max-h-[420px] rounded-xl shadow-2xl border flex flex-col"
          style={{
            top: `${dropdownPos.top}px`,
            right: `${dropdownPos.right}px`,
            background: 'var(--bg-card)',
            borderColor: 'var(--border-light)',
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-3 py-2.5 border-b" style={{ borderColor: 'var(--border-light)' }}>
            {expandedWsId ? (
              <button
                type="button"
                className="flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--text-secondary)' }}
                onClick={() => setExpandedWsId(null)}
              >
                <ChevronLeft size={13} /> Back
              </button>
            ) : (
              <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Sync with another workspace
              </span>
            )}
            <button
              type="button"
              className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
              onClick={() => setOpen(false)}
            >
              <X size={13} style={{ color: 'var(--text-tertiary)' }} />
            </button>
          </div>

          {error && (
            <div className="px-3 py-2 text-xs text-red-600 bg-red-50 dark:bg-red-950/30 border-b" style={{ borderColor: 'var(--border-light)' }}>
              {error}
            </div>
          )}

          {/* Body */}
          <div className="overflow-y-auto flex-1 py-1">
            {!expandedWsId && (
              <>
                {syncsLoading && activeSyncs.length === 0 ? (
                  <div className="flex items-center justify-center py-6 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    <Loader2 size={14} className="animate-spin mr-1.5" /> Loading…
                  </div>
                ) : otherWorkspaces.length === 0 ? (
                  <div className="px-3 py-6 text-xs text-center" style={{ color: 'var(--text-tertiary)' }}>
                    You only have one workspace.
                  </div>
                ) : (
                  otherWorkspaces.map(ws => {
                    const wsActiveCount = activeSyncs.filter(s => s.partner_workspace_id === ws.id).length;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-[var(--bg-hover)] transition-colors text-left"
                        onClick={() => handleExpandWs(ws.id)}
                      >
                        <div
                          className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 text-white text-[11px] font-bold"
                          style={{ background: ws.color }}
                        >
                          {ws.name.charAt(0).toUpperCase()}
                        </div>
                        <span className="truncate flex-1" style={{ color: 'var(--text-primary)' }}>{ws.name}</span>
                        {wsActiveCount > 0 && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
                            style={{ color: 'var(--primary)', background: 'color-mix(in srgb, var(--primary) 12%, transparent)' }}
                          >
                            {wsActiveCount}
                          </span>
                        )}
                        <ChevronRight size={13} style={{ color: 'var(--text-tertiary)' }} />
                      </button>
                    );
                  })
                )}
              </>
            )}

            {expandedWsId && (
              <>
                {wsLoading[expandedWsId] && !wsCategories[expandedWsId] ? (
                  <div className="flex items-center justify-center py-6 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    <Loader2 size={14} className="animate-spin mr-1.5" /> Loading projects…
                  </div>
                ) : (wsCategories[expandedWsId] ?? []).length === 0 ? (
                  <div className="px-3 py-6 text-xs text-center" style={{ color: 'var(--text-tertiary)' }}>
                    No projects in this workspace.
                  </div>
                ) : (
                  (wsCategories[expandedWsId] ?? []).map(cat => {
                    const isActive = activePartnerIds.has(cat.id);
                    const isPending = pendingId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        disabled={isPending}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-[var(--bg-hover)] transition-colors text-left disabled:opacity-50"
                        onClick={() => handleToggleSync(cat.id)}
                      >
                        <span
                          className="w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors"
                          style={{
                            borderColor: isActive ? 'var(--primary)' : 'var(--border-color)',
                            background: isActive ? 'var(--primary)' : 'transparent',
                          }}
                        >
                          {isActive && (
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          )}
                        </span>
                        <span className="truncate flex-1" style={{ color: 'var(--text-primary)' }}>{cat.name}</span>
                        {isPending && <Loader2 size={12} className="animate-spin" style={{ color: 'var(--text-tertiary)' }} />}
                      </button>
                    );
                  })
                )}
              </>
            )}
          </div>

          {/* Footer hint */}
          <div className="px-3 py-2 border-t text-[10px] leading-snug" style={{ borderColor: 'var(--border-light)', color: 'var(--text-tertiary)' }}>
            Syncing copies tasks both ways. Disconnecting keeps existing tasks but stops further updates.
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
