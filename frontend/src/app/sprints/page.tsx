'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useEntityChangeListener } from '@/lib/use-entity-change';
import Link from 'next/link';
import {
  ArrowLeft,
  Plus,
  Zap,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Trash2,
  Pencil,
  X,
  ChevronRight,
  Target,
  Play,
  Archive,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import type { Sprint, Task } from '@/types';

// ── helpers ────────────────────────────────────────────────────────────────

function formatDate(dateStr: string | null | undefined) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function daysLeft(endDate: string | null | undefined): number | null {
  if (!endDate) return null;
  const end = new Date(endDate);
  if (isNaN(end.getTime())) return null;
  const now = new Date();
  end.setHours(23, 59, 59);
  return Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

const STATUS_META: Record<Sprint['status'], { label: string; color: string; bg: string; icon: React.ReactNode }> = {
  planning: { label: 'Planning', color: '#8e8e93', bg: 'rgba(142,142,147,0.12)', icon: <Clock size={12} /> },
  active:   { label: 'Active',   color: '#007aff', bg: 'rgba(0,122,255,0.10)',   icon: <Play size={12} /> },
  completed:{ label: 'Done',     color: '#34c759', bg: 'rgba(52,199,89,0.10)',   icon: <CheckCircle2 size={12} /> },
};

const TASK_STATUS_ORDER = ['Todo', 'In process', 'Stalled', 'Completed'];

// ── Small status badge ─────────────────────────────────────────────────────
function SprintBadge({ status }: { status: Sprint['status'] }) {
  const m = STATUS_META[status] ?? STATUS_META.planning;
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
      style={{ color: m.color, background: m.bg }}
    >
      {m.icon}
      {m.label}
    </span>
  );
}

// ── Task pill ──────────────────────────────────────────────────────────────
function TaskPill({
  task,
  onMove,
  movingId,
  direction,
}: {
  task: Task;
  onMove: (taskId: string) => Promise<void>;
  movingId: string | null;
  direction: 'add' | 'remove';
}) {
  const statusColor: Record<string, string> = {
    'Completed': '#34c759',
    'In process': '#007aff',
    'Stalled': '#af52de',
    'Todo': '#8e8e93',
  };
  return (
    <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--card-bg)] group hover:border-[var(--primary)] transition-colors">
      <span
        className="w-2 h-2 rounded-full shrink-0"
        style={{ background: statusColor[task.status] ?? '#8e8e93' }}
      />
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
          {task.title}
        </div>
        <div className="flex items-center gap-1.5 mt-0.5">
          <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>#{task.task_number}</span>
          {task.priority && task.priority !== 'Normal' && (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
              style={{
                color: task.priority === 'Important' ? '#ff9500' : '#8e8e93',
                background: task.priority === 'Important' ? 'rgba(255,149,0,0.10)' : 'rgba(142,142,147,0.10)',
              }}
            >
              {task.priority}
            </span>
          )}
          {task.work_for && (
            <span className="text-[10px] truncate max-w-[80px]" style={{ color: 'var(--text-tertiary)' }}>{task.work_for}</span>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onMove(task.id)}
        disabled={movingId === task.id}
        className={`shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 ${
          direction === 'add'
            ? 'bg-[var(--primary-light)] text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white'
            : 'bg-red-50 text-red-500 hover:bg-red-100'
        }`}
      >
        {movingId === task.id ? '…' : direction === 'add' ? '+ Sprint' : '− Remove'}
      </button>
    </div>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────

export default function SprintsPage() {
  return (
    <AuthGuard>
      <SprintsInner />
    </AuthGuard>
  );
}

function SprintsInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [selectedSprint, setSelectedSprint] = useState<Sprint | null>(null);
  const [sprintTasks, setSprintTasks] = useState<Task[]>([]);
  const [backlogTasks, setBacklogTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Create / edit sprint form state
  const [showForm, setShowForm] = useState(false);
  const [editingSprint, setEditingSprint] = useState<Sprint | null>(null);
  const [formName, setFormName] = useState('');
  const [formGoal, setFormGoal] = useState('');
  const [formStart, setFormStart] = useState('');
  const [formEnd, setFormEnd] = useState('');
  const [formStatus, setFormStatus] = useState<Sprint['status']>('planning');
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Backlog task search
  const [backlogSearch, setBacklogSearch] = useState('');

  // ── Load sprints ────────────────────────────────────────────────────────
  const loadSprints = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const data = await api.sprints.list(workspaceId);
      setSprints(data);
      // Auto-select active sprint, then most-recently created
      const active = data.find(s => s.status === 'active');
      setSelectedSprint(s => s ? (data.find(d => d.id === s.id) ?? active ?? data[0] ?? null) : (active ?? data[0] ?? null));
    } catch {
      setError('Failed to load sprints');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => { loadSprints(); }, [loadSprints]);

  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'sprint') loadSprints();
    if (msg.entity_type === 'task') loadSprintTasks();
  });

  // ── Load tasks for selected sprint ─────────────────────────────────────
  const loadSprintTasks = useCallback(async () => {
    if (!workspaceId || !selectedSprint) return;
    setTasksLoading(true);
    try {
      const [inSprint, backlog] = await Promise.all([
        api.tasks.list(workspaceId, { sprint_id: selectedSprint.id, limit: '500' }),
        api.tasks.list(workspaceId, { sprint_id: 'none', limit: '500' }),
      ]);
      setSprintTasks(inSprint);
      setBacklogTasks(backlog);
    } catch {
      /* ignore */
    } finally {
      setTasksLoading(false);
    }
  }, [workspaceId, selectedSprint]);

  useEffect(() => { loadSprintTasks(); }, [loadSprintTasks]);

  // ── Move task in/out of sprint ──────────────────────────────────────────
  const addToSprint = useCallback(async (taskId: string) => {
    if (!selectedSprint) return;
    setMovingId(taskId);
    try {
      await api.tasks.update(taskId, { sprint_id: selectedSprint.id } as Partial<Task>);
      await loadSprintTasks();
    } finally {
      setMovingId(null);
    }
  }, [selectedSprint, loadSprintTasks]);

  const removeFromSprint = useCallback(async (taskId: string) => {
    setMovingId(taskId);
    try {
      await api.tasks.update(taskId, { sprint_id: null } as Partial<Task>);
      await loadSprintTasks();
    } finally {
      setMovingId(null);
    }
  }, [loadSprintTasks]);

  // ── Change sprint status ────────────────────────────────────────────────
  const changeStatus = useCallback(async (sprint: Sprint, newStatus: Sprint['status']) => {
    try {
      const updated = await api.sprints.update(sprint.id, { status: newStatus });
      setSprints(prev => prev.map(s => s.id === sprint.id ? { ...s, ...updated } : s));
      setSelectedSprint(s => s?.id === sprint.id ? { ...s, ...updated } : s);
    } catch { /* ignore */ }
  }, []);

  // ── Delete sprint ────────────────────────────────────────────────────────
  const handleDelete = useCallback(async (sprint: Sprint) => {
    if (!confirm(`Delete sprint "${sprint.name}"? Tasks will be moved back to the backlog.`)) return;
    try {
      await api.sprints.delete(sprint.id);
      setSprints(prev => prev.filter(s => s.id !== sprint.id));
      setSelectedSprint(s => s?.id === sprint.id ? null : s);
    } catch { /* ignore */ }
  }, []);

  // ── Open create/edit form ────────────────────────────────────────────────
  const openCreate = () => {
    setEditingSprint(null);
    setFormName(''); setFormGoal(''); setFormStart(''); setFormEnd(''); setFormStatus('planning');
    setFormError(''); setShowForm(true);
  };
  const openEdit = (sprint: Sprint) => {
    setEditingSprint(sprint);
    setFormName(sprint.name); setFormGoal(sprint.goal);
    setFormStart(sprint.start_date ?? ''); setFormEnd(sprint.end_date ?? ''); setFormStatus(sprint.status);
    setFormError(''); setShowForm(true);
  };

  // ── Submit form ──────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) { setFormError('Sprint name is required'); return; }
    setFormSaving(true); setFormError('');
    try {
      if (editingSprint) {
        const updated = await api.sprints.update(editingSprint.id, {
          name: formName.trim(), goal: formGoal, start_date: formStart || null, end_date: formEnd || null, status: formStatus,
        });
        setSprints(prev => prev.map(s => s.id === editingSprint.id ? { ...s, ...updated } : s));
        setSelectedSprint(s => s?.id === editingSprint.id ? { ...s, ...updated } : s);
      } else {
        const created = await api.sprints.create({
          workspace_id: workspaceId, name: formName.trim(), goal: formGoal,
          start_date: formStart || undefined, end_date: formEnd || undefined, status: formStatus,
        });
        setSprints(prev => [created, ...prev]);
        setSelectedSprint(created);
      }
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save sprint');
    } finally {
      setFormSaving(false);
    }
  };

  // ── Filter backlog ────────────────────────────────────────────────────────
  const filteredBacklog = useMemo(() => {
    if (!backlogSearch.trim()) return backlogTasks;
    const q = backlogSearch.toLowerCase();
    return backlogTasks.filter(t => t.title.toLowerCase().includes(q) || t.work_for?.toLowerCase().includes(q));
  }, [backlogTasks, backlogSearch]);

  // ── Sprint progress ───────────────────────────────────────────────────────
  const progress = useMemo(() => {
    if (sprintTasks.length === 0) return 0;
    const done = sprintTasks.filter(t => t.status === 'Completed').length;
    return Math.round((done / sprintTasks.length) * 100);
  }, [sprintTasks]);

  const tasksByStatus = useMemo(() => {
    const map: Record<string, Task[]> = {};
    TASK_STATUS_ORDER.forEach(s => { map[s] = []; });
    sprintTasks.forEach(t => {
      if (map[t.status]) map[t.status].push(t);
      else map['Todo'].push(t);
    });
    return map;
  }, [sprintTasks]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen overflow-hidden" style={{ background: 'var(--background)' }}>
      {/* Left panel: sprint list */}
      <div
        className="w-[280px] shrink-0 flex flex-col border-r border-[var(--border-color)]"
        style={{ background: 'var(--sidebar-bg)' }}
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-4 border-b border-[var(--border-color)]">
          <Link href={getWorkspaceUrl(currentWorkspace, user)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }}>
            <ArrowLeft size={16} />
          </Link>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Zap size={16} style={{ color: 'var(--primary)' }} />
            <span className="text-[14px] font-bold truncate" style={{ color: 'var(--text-primary)' }}>Sprints</span>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--primary)' }}
            title="New Sprint"
          >
            <Plus size={16} />
          </button>
        </div>

        {/* Sprint list */}
        <div className="flex-1 overflow-y-auto py-2 px-2 space-y-1">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-5 h-5 border-2 border-[var(--border-color)] border-t-[var(--primary)] rounded-full animate-spin" />
            </div>
          ) : sprints.length === 0 ? (
            <div className="text-center py-10 px-4">
              <Zap size={28} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--text-tertiary)' }} />
              <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No sprints yet</p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-3 text-[12px] font-semibold px-3 py-1.5 rounded-lg"
                style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}
              >
                Create first sprint
              </button>
            </div>
          ) : (
            sprints.map(sprint => {
              const isSelected = selectedSprint?.id === sprint.id;
              const m = STATUS_META[sprint.status] ?? STATUS_META.planning;
              return (
                <button
                  key={sprint.id}
                  type="button"
                  onClick={() => setSelectedSprint(sprint)}
                  className={`w-full text-left px-3 py-3 rounded-xl transition-colors ${isSelected ? '' : 'hover:bg-[var(--sidebar-hover)]'}`}
                  style={isSelected ? { background: 'var(--primary-light)' } : {}}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span
                      className="text-[12px] font-semibold truncate flex-1"
                      style={{ color: isSelected ? 'var(--primary)' : 'var(--text-primary)' }}
                    >{sprint.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold shrink-0" style={{ color: m.color, background: m.bg }}>
                      {m.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                      {sprint.task_count ?? 0} tasks · {sprint.completed_count ?? 0} done
                    </span>
                    {sprint.end_date && (
                      <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                        · ends {formatDate(sprint.end_date)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right panel: sprint detail */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {!selectedSprint ? (
          <div className="flex-1 flex items-center justify-center" style={{ color: 'var(--text-tertiary)' }}>
            <div className="text-center">
              <Zap size={40} className="mx-auto mb-3 opacity-20" />
              <p className="text-[14px]">Select a sprint to view details</p>
            </div>
          </div>
        ) : (
          <>
            {/* Sprint detail header */}
            <div
              className="flex-none px-6 py-4 border-b border-[var(--border-color)]"
              style={{ background: 'var(--header-bg)' }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5 mb-1">
                    <h1 className="text-[18px] font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {selectedSprint.name}
                    </h1>
                    <SprintBadge status={selectedSprint.status} />
                  </div>
                  {selectedSprint.goal && (
                    <p className="text-[13px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>{selectedSprint.goal}</p>
                  )}
                  <div className="flex items-center gap-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    <span className="flex items-center gap-1"><Calendar size={12} />{formatDate(selectedSprint.start_date)} → {formatDate(selectedSprint.end_date)}</span>
                    {selectedSprint.status === 'active' && daysLeft(selectedSprint.end_date) !== null && (
                      <span
                        className="font-semibold"
                        style={{ color: (daysLeft(selectedSprint.end_date) ?? 99) <= 2 ? '#ff3b30' : 'var(--text-secondary)' }}
                      >
                        {daysLeft(selectedSprint.end_date) === 0 ? 'Ends today!' : `${daysLeft(selectedSprint.end_date)}d left`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Header actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedSprint.status === 'planning' && (
                    <button
                      type="button"
                      onClick={() => changeStatus(selectedSprint, 'active')}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-colors"
                      style={{ background: 'var(--primary)', color: '#fff' }}
                    >
                      <Play size={12} /> Start Sprint
                    </button>
                  )}
                  {selectedSprint.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => changeStatus(selectedSprint, 'completed')}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-colors"
                      style={{ background: 'rgba(52,199,89,0.12)', color: '#34c759' }}
                    >
                      <Archive size={12} /> Complete Sprint
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(selectedSprint)}
                    className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                    title="Edit sprint"
                  ><Pencil size={14} /></button>
                  <button
                    type="button"
                    onClick={() => handleDelete(selectedSprint)}
                    className="p-2 rounded-lg hover:bg-red-50 text-red-400 transition-colors"
                    title="Delete sprint"
                  ><Trash2 size={14} /></button>
                </div>
              </div>

              {/* Progress bar */}
              {sprintTasks.length > 0 && (
                <div className="mt-3 flex items-center gap-3">
                  <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: 'var(--sidebar-hover)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${progress}%`, background: progress === 100 ? '#34c759' : 'var(--primary)' }}
                    />
                  </div>
                  <span className="text-[11px] font-bold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {progress}% · {sprintTasks.filter(t => t.status === 'Completed').length}/{sprintTasks.length} done
                  </span>
                </div>
              )}
            </div>

            {/* Body: Sprint board + Backlog */}
            <div className="flex-1 overflow-hidden flex gap-0">
              {/* Sprint board: task columns */}
              <div className="flex-1 overflow-auto p-5">
                <div className="flex items-center gap-2 mb-4">
                  <Target size={14} style={{ color: 'var(--primary)' }} />
                  <h2 className="text-[13px] font-bold" style={{ color: 'var(--text-primary)' }}>
                    Sprint Board ({sprintTasks.length} tasks)
                  </h2>
                  {tasksLoading && <RefreshCw size={12} className="animate-spin" style={{ color: 'var(--text-tertiary)' }} />}
                </div>

                {sprintTasks.length === 0 && !tasksLoading ? (
                  <div className="text-center py-10 rounded-2xl border-2 border-dashed border-[var(--border-color)]">
                    <AlertCircle size={24} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--text-tertiary)' }} />
                    <p className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>No tasks in this sprint yet</p>
                    <p className="text-[12px] mt-1" style={{ color: 'var(--text-tertiary)' }}>Add tasks from the backlog →</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                    {TASK_STATUS_ORDER.map(status => {
                      const statusColor: Record<string, string> = {
                        'Todo': '#8e8e93', 'In process': '#007aff', 'Stalled': '#af52de', 'Completed': '#34c759',
                      };
                      const tasks = tasksByStatus[status] ?? [];
                      return (
                        <div key={status} className="flex flex-col gap-2">
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="w-2 h-2 rounded-full" style={{ background: statusColor[status] }} />
                            <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                              {status}
                            </span>
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded-full font-bold ml-auto"
                              style={{ background: 'var(--sidebar-hover)', color: 'var(--text-secondary)' }}
                            >{tasks.length}</span>
                          </div>
                          {tasks.map(task => (
                            <TaskPill
                              key={task.id}
                              task={task}
                              onMove={removeFromSprint}
                              movingId={movingId}
                              direction="remove"
                            />
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Backlog sidebar */}
              <div
                className="w-[300px] shrink-0 flex flex-col border-l border-[var(--border-color)]"
                style={{ background: 'var(--sidebar-bg)' }}
              >
                <div className="px-4 py-3 border-b border-[var(--border-color)]">
                  <div className="flex items-center gap-2 mb-2">
                    <ChevronRight size={14} style={{ color: 'var(--text-tertiary)' }} />
                    <span className="text-[12px] font-bold" style={{ color: 'var(--text-primary)' }}>
                      Backlog ({backlogTasks.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 border border-[var(--border-color)] rounded-lg px-2 py-1.5" style={{ background: 'var(--card-bg)' }}>
                    <Circle size={12} style={{ color: 'var(--text-tertiary)' }} />
                    <input
                      type="text"
                      value={backlogSearch}
                      onChange={(e) => setBacklogSearch(e.target.value)}
                      placeholder="Filter backlog…"
                      className="flex-1 text-xs bg-transparent border-none outline-none"
                      style={{ color: 'var(--text-primary)' }}
                    />
                    {backlogSearch && (
                      <button type="button" onClick={() => setBacklogSearch('')}>
                        <X size={10} style={{ color: 'var(--text-tertiary)' }} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {tasksLoading ? (
                    <div className="flex items-center justify-center py-8">
                      <div className="w-4 h-4 border-2 border-[var(--border-color)] border-t-[var(--primary)] rounded-full animate-spin" />
                    </div>
                  ) : filteredBacklog.length === 0 ? (
                    <p className="text-center py-6 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                      {backlogSearch ? 'No tasks match' : 'Backlog is empty 🎉'}
                    </p>
                  ) : (
                    filteredBacklog.map(task => (
                      <TaskPill
                        key={task.id}
                        task={task}
                        onMove={addToSprint}
                        movingId={movingId}
                        direction="add"
                      />
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Create / Edit Sprint modal */}
      {showForm && (
        <>
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" onClick={() => setShowForm(false)} />
          <div className="fixed z-50 inset-0 flex items-center justify-center p-4 pointer-events-none">
            <div
              className="pointer-events-auto w-full max-w-[440px] rounded-2xl shadow-2xl p-6"
              style={{ background: 'var(--card-bg-solid)', border: '1px solid var(--border-color)' }}
            >
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-[16px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  {editingSprint ? 'Edit Sprint' : 'New Sprint'}
                </h2>
                <button type="button" onClick={() => setShowForm(false)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors">
                  <X size={16} style={{ color: 'var(--text-tertiary)' }} />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="text-[12px] font-semibold mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>Sprint Name *</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Sprint 1 — MVP Foundation"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] text-[13px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent"
                    style={{ color: 'var(--text-primary)', background: 'var(--sidebar-hover)' }}
                    autoFocus
                  />
                </div>

                <div>
                  <label className="text-[12px] font-semibold mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>Sprint Goal</label>
                  <textarea
                    value={formGoal}
                    onChange={(e) => setFormGoal(e.target.value)}
                    placeholder="What does success look like for this sprint?"
                    rows={2}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] text-[13px] bg-transparent resize-none focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent"
                    style={{ color: 'var(--text-primary)', background: 'var(--sidebar-hover)' }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[12px] font-semibold mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>Start Date</label>
                    <input
                      type="date"
                      value={formStart}
                      onChange={(e) => setFormStart(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] text-[13px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent"
                      style={{ color: 'var(--text-primary)', background: 'var(--sidebar-hover)' }}
                    />
                  </div>
                  <div>
                    <label className="text-[12px] font-semibold mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>End Date</label>
                    <input
                      type="date"
                      value={formEnd}
                      onChange={(e) => setFormEnd(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] text-[13px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent"
                      style={{ color: 'var(--text-primary)', background: 'var(--sidebar-hover)' }}
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[12px] font-semibold mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>Status</label>
                  <div className="flex gap-2">
                    {(['planning', 'active', 'completed'] as Sprint['status'][]).map(s => {
                      const m = STATUS_META[s];
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setFormStatus(s)}
                          className="flex-1 px-2 py-2 rounded-xl text-[11px] font-semibold transition-colors border"
                          style={formStatus === s
                            ? { background: m.bg, color: m.color, borderColor: m.color }
                            : { background: 'transparent', color: 'var(--text-tertiary)', borderColor: 'var(--border-color)' }}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {formError && (
                  <p className="text-[12px] text-red-500 flex items-center gap-1">
                    <AlertCircle size={12} /> {formError}
                  </p>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowForm(false)}
                    className="flex-1 px-4 py-2.5 rounded-xl text-[13px] font-semibold border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={formSaving || !formName.trim()}
                    className="flex-1 px-4 py-2.5 rounded-xl text-[13px] font-semibold transition-colors disabled:opacity-50"
                    style={{ background: 'var(--primary)', color: '#fff' }}
                  >
                    {formSaving ? 'Saving…' : editingSprint ? 'Save Changes' : 'Create Sprint'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
