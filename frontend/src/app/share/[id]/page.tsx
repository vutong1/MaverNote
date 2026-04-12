'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  ListTodo,
  Loader,
  Pause,
  TrendingUp,
  AlertTriangle,
  Pencil,
  Eye,
  Lock,
  FileText,
} from 'lucide-react';
import { Task, ColumnConfig } from '@/types';
import { NATIVE_TASK_FIELDS } from '@/lib/column-layouts';
import ProjectTaskTable from '@/components/ProjectTaskTable';
import { lazy, Suspense } from 'react';

const RichTextEditor = lazy(() => import('@/components/RichTextEditor'));

const API = '/api';

interface ShareInfo { id: string; mode: string; is_public: number; category_id: string | null; doc_id: string | null; workspace_id: string }
interface ShareMetrics { total: number; completed: number; inProgress: number; stalled: number; todo: number; completionRate: number; startDate: string | null; endDate: string | null; totalWorkloadDays: number }
interface DocData { id: string; title: string; content: string; updated_at: string }
interface SharePayload {
  share: ShareInfo;
  categoryName?: string;
  tasks?: Task[];
  metrics?: ShareMetrics;
  type: 'project' | 'document';
  doc?: DocData;
}

function MetricCard({ icon, label, value, color, bg }: { icon: React.ReactNode; label: string; value: string | number; color: string; bg: string }) {
  return (
    <div
      className="rounded-2xl p-4 flex items-center gap-3 glass-surface shadow-sm"
      style={{ background: bg }}
    >
      <div
        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`, color }}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-2xl font-semibold tracking-tight tabular-nums" style={{ color, letterSpacing: '-0.02em' }}>
          {value}
        </div>
        <div className="text-[11px] font-medium mt-0.5" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </div>
      </div>
    </div>
  );
}

function ProgressBar({ completed, inProgress, stalled, todo, total }: ShareMetrics) {
  if (total === 0) return null;
  const segments = [
    { pct: (completed / total) * 100, color: 'var(--success)', label: 'Completed' },
    { pct: (inProgress / total) * 100, color: 'var(--warning)', label: 'In Progress' },
    { pct: (stalled / total) * 100, color: 'var(--purple)', label: 'Stalled' },
    { pct: (todo / total) * 100, color: 'color-mix(in srgb, var(--text-tertiary) 35%, var(--card-bg-solid))', label: 'Todo' },
  ];
  return (
    <div>
      <div className="flex h-2 rounded-full overflow-hidden mb-2.5 ring-1 ring-inset" style={{ background: 'var(--sidebar-hover)', boxShadow: 'inset 0 0 0 1px var(--border-color)' }}>
        {segments.map((s) => s.pct > 0 ? <div key={s.label} style={{ width: `${s.pct}%`, background: s.color }} title={`${s.label}: ${Math.round(s.pct)}%`} /> : null)}
      </div>
      <div className="flex flex-wrap gap-4 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
        {segments.map((s) => <span key={s.label} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />{s.label}</span>)}
      </div>
    </div>
  );
}

function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, { bg: string; text: string }> = { Important: { bg: '#fef2f2', text: '#dc2626' }, Normal: { bg: '#f0fdf4', text: '#16a34a' }, Low: { bg: '#f8fafc', text: '#64748b' } };
  const s = styles[priority] || styles.Normal;
  return <span className="px-2 py-0.5 rounded text-[11px] font-medium" style={{ backgroundColor: s.bg, color: s.text }}>{priority}</span>;
}

function StatusDot({ status }: { status: string }) {
  const colors: Record<string, string> = {
    Completed: 'var(--success)',
    'In process': 'var(--warning)',
    Stalled: 'var(--purple)',
    Todo: 'var(--text-tertiary)',
  };
  return <span className="w-2 h-2 rounded-full inline-block shrink-0" style={{ backgroundColor: colors[status] || 'var(--text-tertiary)' }} />;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** DD/MM/YYYY from estimate_deadline or end_date */
function parseTaskDeadlineDMY(s: string | undefined): Date | null {
  if (!s || !String(s).trim()) return null;
  const parts = String(s).trim().split('/');
  if (parts.length !== 3) return null;
  const d = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const y = parseInt(parts[2], 10);
  if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y)) return null;
  const dt = new Date(y, m - 1, d);
  return isNaN(dt.getTime()) ? null : dt;
}

function monthProjectSortKey(t: {
  estimate_deadline?: string;
  end_date?: string;
  work_for?: string;
}): { bucket: string; project: string; monthLabel: string } {
  const project = (t.work_for || '').trim() || '—';
  const d = parseTaskDeadlineDMY(t.estimate_deadline) || parseTaskDeadlineDMY(t.end_date);
  if (!d) {
    return { bucket: `${project}\t9999-99`, project, monthLabel: 'No deadline' };
  }
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const bucket = `${project}\t${y}-${mo}`;
  const monthLabel = d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return { bucket, project, monthLabel };
}

type DashboardTask = {
  id?: string;
  parent_task_id?: string | null;
  title: string;
  status: string;
  priority: string;
  estimate_deadline: string;
  end_date?: string;
  work_for?: string;
  assignees?: string;
};

type GroupedDashRow = DashboardTask & {
  monthRowSpan: number;
  monthPrimary: string;
  monthSecondary: string;
  depth: number;
  guides: ('line' | 'branch' | 'last' | 'none')[];
};

function buildGroupedDashboardRows(tasks: DashboardTask[]): GroupedDashRow[] {
  const meta = tasks.map((task) => {
    const { bucket, project, monthLabel } = monthProjectSortKey(task);
    return { task, bucket, project, monthLabel };
  });
  meta.sort((a, b) => {
    const c = a.bucket.localeCompare(b.bucket);
    if (c !== 0) return c;
    const da = a.task.estimate_deadline || a.task.end_date || '';
    const db_ = b.task.estimate_deadline || b.task.end_date || '';
    const c2 = da.localeCompare(db_);
    if (c2 !== 0) return c2;
    return a.task.title.localeCompare(b.task.title);
  });

  const out: GroupedDashRow[] = [];
  let i = 0;
  while (i < meta.length) {
    const { bucket, monthLabel, project } = meta[i];
    let j = i;
    while (j < meta.length && meta[j].bucket === bucket) j++;
    // Hierarchical sort within bucket
    const bucketTasks = meta.slice(i, j).map(m => m.task);
    const taskSet = new Set(bucketTasks.filter(t => t.id).map(t => t.id!));
    const cMap = new Map<string, DashboardTask[]>();
    const topLevel: DashboardTask[] = [];
    for (const t of bucketTasks) {
      if (t.parent_task_id && taskSet.has(t.parent_task_id)) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: { task: DashboardTask; depth: number; isLast: boolean; chain: string[] }[] = [];
    const lastSet = new Set<string>();
    const walk = (list: DashboardTask[], depth: number, chain: string[]) => {
      for (let idx = 0; idx < list.length; idx++) {
        const t = list[idx];
        if (idx === list.length - 1 && t.id) lastSet.add(t.id);
        ordered.push({ task: t, depth, isLast: idx === list.length - 1, chain });
        const kids = t.id ? cMap.get(t.id) : undefined;
        if (kids) walk(kids, depth + 1, [...chain, t.id!]);
      }
    };
    walk(topLevel, 0, []);
    const span = ordered.length;
    for (let k = 0; k < ordered.length; k++) {
      const { task, depth, isLast, chain } = ordered[k];
      const guides: ('line' | 'branch' | 'last' | 'none')[] = [];
      for (let g = 0; g < depth; g++) {
        if (g === depth - 1) {
          guides.push(isLast ? 'last' : 'branch');
        } else {
          guides.push(lastSet.has(chain[g + 1]) ? 'none' : 'line');
        }
      }
      out.push({
        ...task,
        monthRowSpan: k === 0 ? span : 0,
        monthPrimary: monthLabel,
        monthSecondary: project,
        depth,
        guides,
      });
    }
    i = j;
  }
  return out;
}

function ViewDashboard({ categoryName, tasks, metrics }: { categoryName: string; tasks: DashboardTask[]; metrics: ShareMetrics }) {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
          Shared dashboard
        </p>
        <h2 className="text-[22px] sm:text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}>
          {categoryName}
        </h2>
      </header>
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <MetricCard icon={<ListTodo size={20} strokeWidth={1.75} />} label="Total Tasks" value={metrics.total} color="var(--primary)" bg="var(--card-bg-solid)" />
        <MetricCard icon={<CheckCircle2 size={20} strokeWidth={1.75} />} label="Completed" value={metrics.completed} color="var(--success)" bg="var(--card-bg-solid)" />
        <MetricCard icon={<TrendingUp size={20} strokeWidth={1.75} />} label="In Progress" value={metrics.inProgress} color="var(--warning)" bg="var(--card-bg-solid)" />
        <MetricCard icon={<Pause size={20} strokeWidth={1.75} />} label="Stalled" value={metrics.stalled} color="var(--purple)" bg="var(--card-bg-solid)" />
        <MetricCard icon={<Clock size={20} strokeWidth={1.75} />} label="Completion" value={`${metrics.completionRate}%`} color="var(--cyan)" bg="var(--card-bg-solid)" />
      </section>
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        {[
          { icon: <Calendar size={13} strokeWidth={2} />, label: 'Start Date', value: formatDate(metrics.startDate) },
          { icon: <Calendar size={13} strokeWidth={2} />, label: 'End Date', value: formatDate(metrics.endDate) },
          { icon: <Clock size={13} strokeWidth={2} />, label: 'Total Workload', value: `${metrics.totalWorkloadDays} days` },
        ].map((cell) => (
          <div key={cell.label} className="rounded-2xl p-4 glass-surface">
            <div className="flex items-center gap-2 text-[11px] font-semibold mb-1.5" style={{ color: 'var(--text-tertiary)' }}>
              {cell.icon}
              {cell.label}
            </div>
            <div className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              {cell.value}
            </div>
          </div>
        ))}
      </section>
      <section className="rounded-2xl p-5 sm:p-6 glass-surface-strong">
        <h2 className="text-[15px] font-semibold mb-4 tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Progress overview
        </h2>
        <ProgressBar {...metrics} />
      </section>
      <section className="rounded-2xl overflow-hidden glass-surface border border-[var(--border-color)]">
        <div className="px-5 py-3.5 border-b border-[var(--border-color)]" style={{ background: 'var(--card-bg-solid)' }}>
          <h2 className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Tasks ({tasks.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="text-left border-b border-[var(--border-color)]" style={{ color: 'var(--text-secondary)', background: 'color-mix(in srgb, var(--card-bg-solid) 92%, var(--primary) 8%)' }}>
                <th className="px-5 py-2.5 font-semibold">#</th>
                <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Month</th>
                <th className="px-5 py-2.5 font-semibold">Task</th>
                <th className="px-5 py-2.5 font-semibold">Status</th>
                <th className="px-5 py-2.5 font-semibold">Priority</th>
                <th className="px-5 py-2.5 font-semibold">Assignees</th>
                <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Deadline</th>
              </tr>
            </thead>
            <tbody>
              {buildGroupedDashboardRows(tasks).map((t, i) => (
                <tr key={i} className="border-t border-[var(--border-color)] transition-colors hover:bg-[var(--row-hover)]" style={{ borderColor: 'var(--border-color)' }}>
                  <td className="px-5 py-2.5 tabular-nums" style={{ color: 'var(--text-tertiary)' }}>{i + 1}</td>
                  {t.monthRowSpan > 0 ? (
                    <td
                      rowSpan={t.monthRowSpan}
                      className="px-5 py-2.5 align-top border-r border-[var(--border-color)] min-w-[120px] max-w-[160px]"
                      style={{ color: 'var(--text-primary)', background: 'color-mix(in srgb, var(--card-bg-solid) 88%, var(--primary) 6%)' }}
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="font-semibold leading-tight">{t.monthPrimary}</span>
                        <span className="text-[11px] font-medium leading-snug" style={{ color: 'var(--text-secondary)' }}>
                          {t.monthSecondary}
                        </span>
                      </div>
                    </td>
                  ) : null}
                  <td className="px-5 py-2.5 font-medium max-w-[280px]" style={{ color: 'var(--text-primary)' }} title={t.title}>
                    <div className="flex items-stretch">
                      {t.guides.map((g, gi) => (
                        <div key={gi} className="tree-guide">
                          {g === 'line' && <div className="tree-vline" />}
                          {g === 'branch' && <><div className="tree-tee-top" /><div className="tree-tee-bend" /><div className="tree-tee-bottom" /></>}
                          {g === 'last' && <><div className="tree-elbow-top" /><div className="tree-elbow-bend" /></>}
                        </div>
                      ))}
                      <span className="truncate self-center">{t.title}</span>
                    </div>
                  </td>
                  <td className="px-5 py-2.5"><span className="flex items-center gap-1.5"><StatusDot status={t.status} /> {t.status}</span></td>
                  <td className="px-5 py-2.5"><PriorityBadge priority={t.priority} /></td>
                  <td className="px-5 py-2.5 max-w-[140px]" style={{ color: 'var(--text-secondary)' }} title={(t.assignees || '').trim() || undefined}>
                    {(t.assignees || '').trim() || '—'}
                  </td>
                  <td className="px-5 py-2.5 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{t.estimate_deadline || t.end_date || '—'}</td>
                </tr>
              ))}
              {tasks.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
                    No tasks found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function EditableProjectView({ tasks: initialTasks, categoryName, shareId, metrics, workspaceId }: { tasks: Task[]; categoryName: string; shareId: string; metrics: ShareMetrics | undefined; workspaceId: string }) {
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const [columns, setColumns] = useState<ColumnConfig[]>(() => NATIVE_TASK_FIELDS.map((c) => ({ ...c })));
  const projectNames: string[] = [];

  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const inProgress = tasks.filter((t) => t.status === 'In process').length;
  const stalled = tasks.filter((t) => t.status === 'Stalled').length;
  const pct = tasks.length > 0 ? Math.round((completed / tasks.length) * 100) : 0;

  const reload = useCallback(async () => {
    try {
      const resp = await fetch(`${API}/public/share/${shareId}`);
      if (resp.ok) {
        const d = await resp.json();
        if (d.tasks) setTasks(d.tasks);
      }
    } catch { /* ignore */ }
  }, [shareId]);

  const handleUpdate = async (id: string, data: Partial<Task>) => {
    try {
      const resp = await fetch(`${API}/tasks/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (resp.ok) {
        const updated = await resp.json();
        setTasks((list) => list.map((t) => (t.id === id ? updated : t)));
      } else {
        const error = await resp.json().catch(() => ({ error: 'Update failed' }));
        alert(error.error || 'Failed to update task');
      }
    } catch (err) { 
      console.error('Update failed:', err);
      alert('Failed to update task');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this task?')) return;
    try {
      const resp = await fetch(`${API}/tasks/${id}`, { method: 'DELETE' });
      if (!resp.ok) {
        const error = await resp.json().catch(() => ({ error: 'Delete failed' }));
        alert(error.error || 'Failed to delete task');
        return;
      }
      setTasks((prev) => prev.filter((t) => t.id !== id));
    } catch (err) { 
      console.error('Delete failed:', err);
      alert('Failed to delete task');
    }
  };

  const handleAddTask = async () => {
    try {
      const resp = await fetch(`${API}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'New task', priority: 'Normal', status: 'Todo', workspace_id: workspaceId }),
      });
      if (resp.ok) {
        const newTask = await resp.json();
        setTasks((prev) => [...prev, newTask]);
      } else {
        alert('Failed to add task');
      }
    } catch (err) {
      console.error('Add failed:', err);
      alert('Failed to add task');
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0" style={{ background: 'var(--background)' }}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-[var(--border-color)] glass-surface shrink-0">
        <button
          type="button"
          onClick={handleAddTask}
          className="flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold rounded-[10px] transition-colors shadow-sm"
          style={{ background: 'var(--primary)', color: '#fff', boxShadow: '0 1px 2px var(--shadow-color)' }}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden><line x1="12" x2="12" y1="5" y2="19" /><line x1="5" x2="19" y1="12" y2="12" /></svg>
          Add record
        </button>

        <div className="w-px h-5 shrink-0" style={{ background: 'var(--border-color)' }} />

        <button
          type="button"
          onClick={reload}
          className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-[10px] transition-colors"
          style={{ color: 'var(--text-secondary)', background: 'var(--sidebar-hover)' }}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" /><path d="M16 16h5v5" /></svg>
          Refresh
        </button>

        <div className="flex-1 min-w-[8px]" />

        <div className="hidden sm:flex items-center gap-3 text-[11px] font-medium">
          <span style={{ color: 'var(--text-secondary)' }}>{tasks.length} tasks</span>
          <span className="flex items-center gap-1" style={{ color: 'var(--success)' }}>
            <CheckCircle2 size={12} strokeWidth={2} /> {completed}
          </span>
          <span className="flex items-center gap-1" style={{ color: 'var(--warning)' }}>
            <TrendingUp size={12} strokeWidth={2} /> {inProgress}
          </span>
          <span className="flex items-center gap-1" style={{ color: 'var(--purple)' }}>
            <Pause size={12} strokeWidth={2} /> {stalled}
          </span>
          <span className="tabular-nums" style={{ color: 'var(--cyan)' }}>{pct}%</span>
        </div>
      </div>

      <ProjectTaskTable
        tasks={tasks}
        onUpdateTask={handleUpdate}
        onDeleteTask={handleDelete}
        columns={columns}
        onColumnsChange={setColumns}
        rowHeight="default"
        projectNames={projectNames}
      />
    </div>
  );
}

function SharedDocView({ doc, mode }: { doc: DocData; mode: string }) {
  const [title, setTitle] = useState(doc.title);
  const [content, setContent] = useState(doc.content);
  const [saving, setSaving] = useState(false);
  const isEdit = mode === 'edit';

  const save = useCallback(async (newTitle: string, newContent: string) => {
    setSaving(true);
    try {
      const resp = await fetch(`${API}/docs/${doc.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: newTitle, content: newContent }) });
      if (!resp.ok) {
        const error = await resp.json().catch(() => ({ error: 'Save failed' }));
        console.error('Save failed:', error.error);
        alert(error.error || 'Failed to save document');
      }
    } catch (err) { 
      console.error('Save error:', err);
      alert('Failed to save document');
    } finally {
      setSaving(false);
    }
  }, [doc.id]);

  useEffect(() => {
    if (!isEdit) return;
    const t = setTimeout(() => save(title, content), 1000);
    return () => clearTimeout(t);
  }, [title, content, isEdit, save]);

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-8 py-8 sm:py-10">
      {isEdit ? (
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full text-[26px] sm:text-[28px] font-semibold border-none outline-none bg-transparent mb-3 tracking-tight placeholder:opacity-40"
          style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}
          placeholder="Untitled"
        />
      ) : (
        <h1 className="text-[26px] sm:text-[28px] font-semibold mb-3 tracking-tight" style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}>
          {doc.title}
        </h1>
      )}
      <div className="text-[11px] font-medium mb-8 flex items-center gap-2" style={{ color: 'var(--text-tertiary)' }}>
        <span>Last updated {new Date(doc.updated_at).toLocaleString()}</span>
        {saving && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
            Saving…
          </span>
        )}
      </div>
      <div className="rounded-2xl p-5 sm:p-6 glass-surface min-h-[240px]">
      <Suspense fallback={<div className="text-[13px] font-medium" style={{ color: 'var(--text-tertiary)' }}>Loading editor…</div>}>
        <RichTextEditor
          content={content}
          onUpdate={(html) => setContent(html)}
          editable={isEdit}
        />
      </Suspense>
      </div>
    </main>
  );
}

export default function SharePage() {
  const params = useParams();
  const shareId = params.id as string;

  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const prev = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'light');
    return () => {
      if (prev) document.documentElement.setAttribute('data-theme', prev);
      else document.documentElement.removeAttribute('data-theme');
    };
  }, []);

  useEffect(() => {
    if (!shareId) return;
    fetch(`${API}/public/share/${shareId}`)
      .then((r) => {
        if (!r.ok) throw new Error(r.status === 404 ? 'Share link not found' : r.status === 403 ? 'This share is private' : 'Failed to load');
        return r.json();
      })
      .then((raw: SharePayload & { type?: string }) => {
        const t = raw.type === 'document' ? 'document' : 'project';
        setData({ ...raw, type: t });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [shareId]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex items-center gap-3 rounded-2xl px-6 py-4 glass-surface">
          <Loader size={20} className="animate-spin shrink-0" style={{ color: 'var(--primary)' }} />
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Loading shared content…</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4" style={{ background: 'var(--background)' }}>
        <div className="text-center max-w-sm rounded-2xl p-8 glass-surface-strong border border-[var(--border-color)]">
          <AlertTriangle size={40} className="mx-auto mb-4" style={{ color: 'var(--warning)' }} strokeWidth={1.5} />
          <h1 className="text-[17px] font-semibold mb-2 tracking-tight" style={{ color: 'var(--text-primary)' }}>{error || 'Something went wrong'}</h1>
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>This share link may be invalid, private, or expired.</p>
        </div>
      </div>
    );
  }

  const { share } = data;
  const isEdit = share.mode === 'edit';
  const isDoc = data.type === 'document';

  const modeLabel = isEdit ? 'Edit mode' : 'View only';
  const modeIcon = isEdit ? <Pencil size={12} /> : <Eye size={12} />;
  const accessLabel = share.is_public ? 'Public' : 'Private';
  const accessIcon = share.is_public ? null : <Lock size={10} />;

  const isEditProjectShare = isEdit && !isDoc && data.tasks;

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--background)' }}>
      <header className="sticky top-0 z-20 shrink-0 border-b border-[var(--border-color)] glass-surface-strong">
        <div className={`flex items-center justify-between gap-3 ${isEditProjectShare ? 'px-4 py-2.5' : 'max-w-5xl mx-auto px-4 sm:px-6 py-3'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm"
              style={{ background: 'var(--primary)', color: '#fff' }}
            >
              {isDoc ? <FileText size={16} strokeWidth={1.75} /> : <BarChart3 size={16} strokeWidth={1.75} />}
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-semibold truncate flex items-center gap-2 tracking-tight" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
                {data.categoryName ?? data.doc?.title ?? 'Shared'}
                <span className="text-[11px] font-medium hidden sm:inline" style={{ color: 'var(--text-tertiary)' }}>· MaverNote</span>
              </div>
              {isEditProjectShare && (
                <div className="text-[10px] font-medium mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  Collaborative editing · saves to server
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            <span
              className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border"
              style={
                isEdit
                  ? { background: 'color-mix(in srgb, var(--warning) 12%, transparent)', color: 'var(--warning)', borderColor: 'color-mix(in srgb, var(--warning) 28%, transparent)' }
                  : { background: 'var(--primary-light)', color: 'var(--primary)', borderColor: 'color-mix(in srgb, var(--primary) 20%, transparent)' }
              }
            >
              {modeIcon} {modeLabel}
            </span>
            <span
              className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border"
              style={
                share.is_public
                  ? { background: 'color-mix(in srgb, var(--success) 12%, transparent)', color: 'var(--success)', borderColor: 'color-mix(in srgb, var(--success) 25%, transparent)' }
                  : { background: 'color-mix(in srgb, var(--warning) 10%, transparent)', color: 'var(--warning)', borderColor: 'color-mix(in srgb, var(--warning) 22%, transparent)' }
              }
            >
              {accessIcon} {accessLabel}
            </span>
          </div>
        </div>
      </header>

      {isDoc && data.doc ? (
        <SharedDocView doc={data.doc} mode={share.mode} />
      ) : isEditProjectShare ? (
        <EditableProjectView tasks={data.tasks as Task[]} categoryName={data.categoryName ?? 'Tasks'} shareId={shareId} metrics={data.metrics} workspaceId={share.workspace_id} />
      ) : data.tasks && data.metrics ? (
        <ViewDashboard categoryName={data.categoryName ?? 'Tasks'} tasks={data.tasks as DashboardTask[]} metrics={data.metrics} />
      ) : null}

      {!isEditProjectShare && (
        <footer className="text-center text-[11px] font-medium py-6 shrink-0" style={{ color: 'var(--text-tertiary)' }}>
          MaverNote · {isEdit ? 'Collaborative editor' : 'Project dashboard'} · {new Date().getFullYear()}
        </footer>
      )}
    </div>
  );
}
