'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, CheckSquare, Loader2, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Category, Task } from '@/types';

/**
 * Detects `task` / `project` keywords in chat input and surfaces a picker
 * so the user can tag a concrete project or task. Selected items are
 * appended to the input as plain-text markers (`@Project:"name"`, `@Task:#42 "title"`)
 * which the AI orchestrator reads as context — no extra backend plumbing required.
 */

type HintKind = 'project' | 'task';

const TRIGGER_PATTERNS: Array<{ re: RegExp; kind: HintKind }> = [
  { re: /\bproject\b|\bprojects\b|\bdự\s*án\b/i, kind: 'project' },
  { re: /\btask\b|\btasks\b|\bcông\s*việc\b|\bnhiệm\s*vụ\b/i, kind: 'task' },
];

function detectKind(text: string): HintKind | null {
  // Return the kind that appears LAST in the text (closest to the cursor)
  let best: { idx: number; kind: HintKind } | null = null;
  for (const { re, kind } of TRIGGER_PATTERNS) {
    const m = text.match(re);
    if (m && m.index != null && (best == null || m.index > best.idx)) {
      best = { idx: m.index, kind };
    }
  }
  return best?.kind ?? null;
}

export interface MentionHintsProps {
  value: string;
  workspaceId: string;
  /** Text to insert; kind tells the parent which trigger word to replace. */
  onPick: (insertion: string, kind: HintKind) => void;
  /** Called when the popover should close (e.g. after pick, or dismiss). */
  onDismiss: () => void;
  /**
   * When true the popover is visible. Parent controls this based on focus +
   * trigger detection so we don't keep it open after the user picks.
   */
  open: boolean;
}

export default function MentionHints({ value, workspaceId, onPick, onDismiss, open }: MentionHintsProps) {
  const kind = useMemo(() => detectKind(value), [value]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const lastWorkspaceRef = useRef<string>('');

  // Fetch once per workspace, lazily on first open
  useEffect(() => {
    if (!open || !workspaceId) return;
    if (loaded && lastWorkspaceRef.current === workspaceId) return;
    let cancelled = false;
    setLoading(true);
    lastWorkspaceRef.current = workspaceId;
    Promise.all([
      api.categories.list(workspaceId).catch(() => [] as Category[]),
      api.tasks.list(workspaceId, { all_tasks: 'true' }).catch(() => [] as Task[]),
    ])
      .then(([cats, tks]) => {
        if (cancelled) return;
        setCategories(cats);
        setTasks(tks);
        setLoaded(true);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, workspaceId, loaded]);

  // Reset search when popover closes
  useEffect(() => {
    if (!open) {
      setSearchMode(false);
      setSearchQuery('');
    }
  }, [open]);

  useEffect(() => {
    if (searchMode) setTimeout(() => searchRef.current?.focus(), 30);
  }, [searchMode]);

  const projects = useMemo(
    () => categories.filter(c => c.type === 'project'),
    [categories]
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? projects.filter(p => p.name.toLowerCase().includes(q))
      : projects;
    return list.slice(0, searchMode ? 40 : 6);
  }, [projects, searchQuery, searchMode]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? tasks.filter(t => t.title.toLowerCase().includes(q))
      : tasks;
    // Newest first when no query — recent tasks are usually what users mean
    const sorted = q ? list : [...list].sort((a, b) => (b.task_number || 0) - (a.task_number || 0));
    return sorted.slice(0, searchMode ? 40 : 6);
  }, [tasks, searchQuery, searchMode]);

  const handlePickProject = (p: Category) => {
    onPick(` @Project:"${p.name}" `, 'project');
    onDismiss();
  };
  const handlePickTask = (t: Task) => {
    onPick(` @Task:#${t.task_number} "${t.title}" `, 'task');
    onDismiss();
  };

  const handleKey = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (searchMode) setSearchMode(false);
      else onDismiss();
    }
  }, [searchMode, onDismiss]);

  if (!open || !kind) return null;

  const showProjects = kind === 'project' || searchMode;
  const showTasks = kind === 'task' || searchMode;

  return (
    <div
      className="absolute bottom-full left-0 right-0 mb-2 z-50"
      onKeyDown={handleKey}
    >
      <div className="bg-[var(--background)] border border-[var(--border-color)] rounded-2xl shadow-2xl overflow-hidden max-h-[340px] flex flex-col">
        {/* Header */}
        <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-[var(--border-color)] bg-[var(--bg-secondary)]">
          <div className="flex-1 flex items-center gap-2 text-[12px] text-[var(--text-tertiary)] font-medium">
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            <span>
              {searchMode
                ? 'Search projects & tasks'
                : kind === 'project'
                  ? `Tag a project${projects.length ? ` · ${projects.length} available` : ''}`
                  : `Tag a task${tasks.length ? ` · ${tasks.length} available` : ''}`}
            </span>
          </div>
          {!searchMode && (
            <button
              type="button"
              onClick={() => setSearchMode(true)}
              className="text-[11px] font-semibold px-2 py-1 rounded-md bg-[var(--background)] border border-[var(--border-color)] hover:border-[var(--primary)] text-[var(--text-secondary)] hover:text-[var(--primary)] transition-colors flex items-center gap-1"
              title="Search more"
            >
              <Search size={11} /> Search more
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className="p-1 rounded-md hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
            aria-label="Dismiss hints"
            title="Dismiss"
          >
            <X size={13} />
          </button>
        </div>

        {/* Search input */}
        {searchMode && (
          <div className="shrink-0 px-3 py-2 border-b border-[var(--border-color)]">
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Type to filter..."
                className="w-full pl-7 pr-2 py-1.5 text-[12px] rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-color)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15 transition-all"
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {loading && !loaded ? (
            <div className="py-6 flex items-center justify-center text-[12px] text-[var(--text-tertiary)]">
              <Loader2 size={13} className="animate-spin mr-2" /> Loading suggestions...
            </div>
          ) : (
            <div className="py-1">
              {showProjects && filteredProjects.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
                    Projects
                  </div>
                  {filteredProjects.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handlePickProject(p)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[var(--sidebar-hover)] transition-colors"
                    >
                      <div className="w-6 h-6 rounded-md bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
                        <Briefcase size={13} />
                      </div>
                      <span className="flex-1 min-w-0 text-[13px] truncate">{p.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {showTasks && filteredTasks.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
                    Tasks
                  </div>
                  {filteredTasks.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handlePickTask(t)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[var(--sidebar-hover)] transition-colors"
                    >
                      <div className="w-6 h-6 rounded-md bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                        <CheckSquare size={13} />
                      </div>
                      <span className="text-[11px] font-mono text-[var(--text-tertiary)] shrink-0">#{t.task_number}</span>
                      <span className="flex-1 min-w-0 text-[13px] truncate">{t.title}</span>
                      {t.priority === 'Important' && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/10 text-red-500 shrink-0">!</span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {loaded && !loading && (
                (showProjects ? filteredProjects.length : 0) + (showTasks ? filteredTasks.length : 0) === 0
              ) && (
                <div className="py-6 px-4 text-center text-[12px] text-[var(--text-tertiary)]">
                  {searchMode
                    ? 'No matches. Try a different query.'
                    : kind === 'project'
                      ? 'No projects in this workspace yet.'
                      : 'No tasks in this workspace yet.'}
                  {!searchMode && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => setSearchMode(true)}
                        className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                      >
                        Search more
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
