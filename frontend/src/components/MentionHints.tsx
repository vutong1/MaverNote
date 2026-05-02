'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, CheckSquare, Clock, Loader2, Plus, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Category, Task } from '@/types';

/**
 * Detects `task` / `project` keywords in chat input and surfaces a picker
 * so the user can tag a concrete project or task. Selected items are
 * appended to the input as plain-text markers (`@Project:"name"`, `@Task:#42 "title"`)
 * which the AI orchestrator reads as context — no extra backend plumbing required.
 *
 * Smart default suggestions (no search query):
 *   - 2 recently picked (tracked in localStorage)
 *   - 2 recently created (newest created_at / task_number)
 * Duplicates between the two groups are removed.
 */

type HintKind = 'project' | 'task';

const TRIGGER_PATTERNS: Array<{ re: RegExp; kind: HintKind }> = [
  { re: /\bproject\b|\bprojects\b|\bdự\s*án\b/i, kind: 'project' },
  { re: /\btask\b|\btasks\b|\bcông\s*việc\b|\bnhiệm\s*vụ\b/i, kind: 'task' },
];

function detectKind(text: string): HintKind | null {
  let best: { idx: number; kind: HintKind } | null = null;
  for (const { re, kind } of TRIGGER_PATTERNS) {
    const m = text.match(re);
    if (m && m.index != null && (best == null || m.index > best.idx)) {
      best = { idx: m.index, kind };
    }
  }
  return best?.kind ?? null;
}

// ── Recent-pick localStorage helpers ────────────────────────────────────────
const RECENT_KEY = 'mention-hints-recent:v1';
const RECENT_MAX = 10; // stored per id

interface RecentEntry { id: string; ts: number }

function loadRecentIds(): RecentEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as RecentEntry[];
  } catch { return []; }
}

function saveRecentId(id: string) {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadRecentIds().filter(e => e.id !== id);
    const next: RecentEntry[] = [{ id, ts: Date.now() }, ...prev].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* quota */ }
}

// ── Build smart 4-item list ─────────────────────────────────────────────────
function buildSmartList<T extends { id: string; created_at?: string }>(
  all: T[],
  recentIds: string[],
  sortKey: (item: T) => number,
): { item: T; badge: 'recent' | 'new' | null }[] {
  // 1. Recently picked (up to 2)
  const recentSet = new Set(recentIds.slice(0, 2));
  const recentItems = recentIds
    .slice(0, 2)
    .map(id => all.find(x => x.id === id))
    .filter(Boolean) as T[];

  // 2. Recently created (up to 2, excluding already-in-recent)
  const newItems = [...all]
    .sort((a, b) => sortKey(b) - sortKey(a))
    .filter(x => !recentSet.has(x.id))
    .slice(0, 2);

  const seen = new Set<string>();
  const result: { item: T; badge: 'recent' | 'new' | null }[] = [];

  for (const item of recentItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      result.push({ item, badge: 'recent' });
    }
  }
  for (const item of newItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      result.push({ item, badge: 'new' });
    }
  }

  return result;
}

export interface MentionHintsProps {
  value: string;
  workspaceId: string;
  /** Text to insert; kind tells the parent which trigger word to replace. */
  onPick: (insertion: string, kind: HintKind) => void;
  /** Called when the popover should close (e.g. after pick, or dismiss). */
  onDismiss: () => void;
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
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastWorkspaceRef = useRef<string>('');

  // Load recent picks from localStorage
  useEffect(() => {
    if (open) setRecentIds(loadRecentIds().map(e => e.id));
  }, [open]);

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
    if (!open) { setSearchMode(false); setSearchQuery(''); }
  }, [open]);

  useEffect(() => {
    if (searchMode) setTimeout(() => searchRef.current?.focus(), 30);
  }, [searchMode]);

  const projects = useMemo(() => categories.filter(c => c.type === 'project'), [categories]);

  // ── Smart default lists (no query) ──────────────────────────────────────
  const smartProjects = useMemo(
    () => buildSmartList(projects, recentIds, p => new Date(p.created_at || 0).getTime()),
    [projects, recentIds]
  );

  const smartTasks = useMemo(
    () => buildSmartList(tasks, recentIds, t => t.task_number || 0),
    [tasks, recentIds]
  );

  // ── Search lists ────────────────────────────────────────────────────────
  const searchedProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return projects.filter(p => p.name.toLowerCase().includes(q)).slice(0, 40);
  }, [projects, searchQuery]);

  const searchedTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return tasks.filter(t => t.title.toLowerCase().includes(q) || String(t.task_number).includes(q)).slice(0, 40);
  }, [tasks, searchQuery]);

  const handlePickProject = (p: Category) => {
    saveRecentId(p.id);
    onPick(` @Project:"${p.name}" `, 'project');
    onDismiss();
  };
  const handlePickTask = (t: Task) => {
    saveRecentId(t.id);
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

  const hasResults = searchMode
    ? (showProjects ? searchedProjects.length : 0) + (showTasks ? searchedTasks.length : 0) > 0
    : (showProjects ? smartProjects.length : 0) + (showTasks ? smartTasks.length : 0) > 0;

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
                  ? 'Tag a project'
                  : 'Tag a task'}
            </span>
          </div>
          {!searchMode && (
            <button
              type="button"
              onClick={() => setSearchMode(true)}
              className="text-[11px] font-semibold px-2 py-1 rounded-md bg-[var(--background)] border border-[var(--border-color)] hover:border-[var(--primary)] text-[var(--text-secondary)] hover:text-[var(--primary)] transition-colors flex items-center gap-1"
              title="Search all"
            >
              <Search size={11} /> Search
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
          ) : !hasResults ? (
            <div className="py-6 px-4 text-center text-[12px] text-[var(--text-tertiary)]">
              {searchMode
                ? 'No matches. Try a different query.'
                : kind === 'project'
                  ? 'No projects in this workspace yet.'
                  : 'No tasks in this workspace yet.'}
            </div>
          ) : searchMode ? (
            /* ── Search results ── */
            <div className="py-1">
              {showProjects && searchedProjects.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Projects</div>
                  {searchedProjects.map(p => (
                    <ProjectRow key={p.id} project={p} badge={null} onPick={handlePickProject} />
                  ))}
                </div>
              )}
              {showTasks && searchedTasks.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Tasks</div>
                  {searchedTasks.map(t => (
                    <TaskRow key={t.id} task={t} badge={null} onPick={handlePickTask} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ── Smart default (2 recent + 2 new) ── */
            <div className="py-1">
              {showProjects && smartProjects.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Projects</div>
                  {smartProjects.map(({ item, badge }) => (
                    <ProjectRow key={item.id} project={item} badge={badge} onPick={handlePickProject} />
                  ))}
                </div>
              )}
              {showTasks && smartTasks.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Tasks</div>
                  {smartTasks.map(({ item, badge }) => (
                    <TaskRow key={item.id} task={item} badge={badge} onPick={handlePickTask} />
                  ))}
                </div>
              )}
              {/* Hint to search more */}
              <div className="px-3 py-2 border-t border-[var(--border-color)] mt-1">
                <button
                  type="button"
                  onClick={() => setSearchMode(true)}
                  className="w-full flex items-center gap-2 text-[11px] text-[var(--text-tertiary)] hover:text-[var(--primary)] transition-colors py-1"
                >
                  <Search size={11} />
                  Search all {kind === 'project' ? 'projects' : 'tasks'}…
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Row sub-components ───────────────────────────────────────────────────────
function Badge({ type }: { type: 'recent' | 'new' | null }) {
  if (!type) return null;
  if (type === 'recent') return (
    <span className="flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
      style={{ background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }}>
      <Clock size={8} />Recent
    </span>
  );
  return (
    <span className="flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
      style={{ background: 'color-mix(in srgb, var(--success) 12%, transparent)', color: 'var(--success)' }}>
      <Plus size={8} />New
    </span>
  );
}

function ProjectRow({ project, badge, onPick }: { project: Category; badge: 'recent' | 'new' | null; onPick: (p: Category) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(project)}
      className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[var(--sidebar-hover)] transition-colors"
    >
      <div className="w-6 h-6 rounded-md bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
        <Briefcase size={13} />
      </div>
      <span className="flex-1 min-w-0 text-[13px] truncate">{project.name}</span>
      <Badge type={badge} />
    </button>
  );
}

function TaskRow({ task, badge, onPick }: { task: Task; badge: 'recent' | 'new' | null; onPick: (t: Task) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(task)}
      className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[var(--sidebar-hover)] transition-colors"
    >
      <div className="w-6 h-6 rounded-md bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
        <CheckSquare size={13} />
      </div>
      <span className="text-[11px] font-mono text-[var(--text-tertiary)] shrink-0">#{task.task_number}</span>
      <span className="flex-1 min-w-0 text-[13px] truncate">{task.title}</span>
      {task.priority === 'Important' && (
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/10 text-red-500 shrink-0">!</span>
      )}
      <Badge type={badge} />
    </button>
  );
}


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
