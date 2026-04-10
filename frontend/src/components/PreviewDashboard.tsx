'use client';

import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  ListTodo,
  Pause,
  TrendingUp,
} from 'lucide-react';
import { Task } from '@/types';

// ── helpers ─────────────────────────────────────────────────────────────────

function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, { bg: string; text: string }> = {
    Important: { bg: '#fef2f2', text: '#dc2626' },
    Normal: { bg: '#f0fdf4', text: '#16a34a' },
    Low: { bg: '#f8fafc', text: '#64748b' },
  };
  const s = styles[priority] || styles.Normal;
  return (
    <span className="px-2 py-0.5 rounded text-[11px] font-medium" style={{ backgroundColor: s.bg, color: s.text }}>
      {priority}
    </span>
  );
}

function StatusDot({ status }: { status: string }) {
  const colors: Record<string, string> = {
    Completed: 'var(--success)',
    'In process': 'var(--warning)',
    Stalled: 'var(--purple)',
    Todo: 'var(--text-tertiary)',
  };
  return (
    <span
      className="w-2 h-2 rounded-full inline-block shrink-0"
      style={{ backgroundColor: colors[status] || 'var(--text-tertiary)' }}
    />
  );
}

function MetricCard({
  icon,
  label,
  value,
  color,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  color: string;
}) {
  return (
    <div className="rounded-2xl p-4 flex items-center gap-3" style={{ background: 'var(--card-bg-solid)', border: '1px solid var(--border-color)' }}>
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

function ProgressBar({
  completed,
  inProgress,
  stalled,
  todo,
  total,
}: {
  completed: number;
  inProgress: number;
  stalled: number;
  todo: number;
  total: number;
}) {
  if (total === 0) return null;
  const segments = [
    { pct: (completed / total) * 100, color: 'var(--success)', label: 'Completed' },
    { pct: (inProgress / total) * 100, color: 'var(--warning)', label: 'In Progress' },
    { pct: (stalled / total) * 100, color: 'var(--purple)', label: 'Stalled' },
    {
      pct: (todo / total) * 100,
      color: 'color-mix(in srgb, var(--text-tertiary) 35%, var(--card-bg-solid))',
      label: 'Todo',
    },
  ];
  return (
    <div>
      <div
        className="flex h-2 rounded-full overflow-hidden mb-2.5"
        style={{ background: 'var(--sidebar-hover)', boxShadow: 'inset 0 0 0 1px var(--border-color)' }}
      >
        {segments.map((s) =>
          s.pct > 0 ? (
            <div
              key={s.label}
              style={{ width: `${s.pct}%`, background: s.color }}
              title={`${s.label}: ${Math.round(s.pct)}%`}
            />
          ) : null,
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
        {segments.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── grouping logic ────────────────────────────────────────────────────────────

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

function monthProjectKey(task: Task): { bucket: string; monthLabel: string; project: string } {
  const project = (task.work_for || '').trim() || '—';
  const d = parseTaskDeadlineDMY(task.estimate_deadline) || parseTaskDeadlineDMY(task.end_date);
  if (!d) return { bucket: `${project}\t9999-99`, monthLabel: 'No deadline', project };
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const monthLabel = d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return { bucket: `${project}\t${y}-${mo}`, monthLabel, project };
}

type GroupedRow = Task & { monthRowSpan: number; monthPrimary: string; monthSecondary: string; depth: number; guides: ('line' | 'branch' | 'last' | 'none')[] };

function buildGroupedRows(tasks: Task[]): GroupedRow[] {
  const meta = tasks.map((task) => ({ task, ...monthProjectKey(task) }));
  meta.sort((a, b) => {
    const c = a.bucket.localeCompare(b.bucket);
    if (c !== 0) return c;
    const da = a.task.estimate_deadline || a.task.end_date || '';
    const db_ = b.task.estimate_deadline || b.task.end_date || '';
    const c2 = da.localeCompare(db_);
    if (c2 !== 0) return c2;
    return a.task.title.localeCompare(b.task.title);
  });

  const out: GroupedRow[] = [];
  let i = 0;
  while (i < meta.length) {
    const { bucket, monthLabel, project } = meta[i];
    let j = i;
    while (j < meta.length && meta[j].bucket === bucket) j++;
    // Hierarchical sort within bucket
    const bucketTasks = meta.slice(i, j).map(m => m.task);
    const taskSet = new Set(bucketTasks.map(t => t.id));
    const cMap = new Map<string, Task[]>();
    const topLevel: Task[] = [];
    for (const t of bucketTasks) {
      if (t.parent_task_id && taskSet.has(t.parent_task_id)) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: { task: Task; depth: number; isLast: boolean; chain: string[] }[] = [];
    const lastSet = new Set<string>();
    const walk = (list: Task[], depth: number, chain: string[]) => {
      for (let idx = 0; idx < list.length; idx++) {
        const t = list[idx];
        if (idx === list.length - 1) lastSet.add(t.id);
        ordered.push({ task: t, depth, isLast: idx === list.length - 1, chain });
        const kids = cMap.get(t.id);
        if (kids) walk(kids, depth + 1, [...chain, t.id]);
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

// ── metrics ───────────────────────────────────────────────────────────────────

function computeMetrics(tasks: Task[]) {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const inProgress = tasks.filter((t) => t.status === 'In process').length;
  const stalled = tasks.filter((t) => t.status === 'Stalled').length;
  const todo = tasks.filter((t) => t.status === 'Todo').length;
  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  function parseDMY(s: string): Date | null {
    if (!s) return null;
    const p = s.split('/');
    if (p.length !== 3) return null;
    const dt = new Date(+p[2], +p[1] - 1, +p[0]);
    return isNaN(dt.getTime()) ? null : dt;
  }

  const startDates = tasks.map((t) => parseDMY(t.start_date || '')).filter(Boolean) as Date[];
  const deadlines = tasks
    .map((t) => parseDMY(t.estimate_deadline || ''))
    .filter(Boolean) as Date[];

  startDates.sort((a, b) => a.getTime() - b.getTime());
  deadlines.sort((a, b) => a.getTime() - b.getTime());

  const startDate = startDates[0]?.toISOString().split('T')[0] ?? null;
  const endDate = deadlines[deadlines.length - 1]?.toISOString().split('T')[0] ?? null;

  const totalTimeDays = tasks.reduce((sum, t) => {
    const td = t.time_to_do || '';
    const hourMatch = td.match(/([\d.]+)\s*hours?/i);
    const dayMatch = td.match(/([\d.]+)\s*days?/i);
    if (dayMatch) return sum + parseFloat(dayMatch[1]);
    if (hourMatch) return sum + parseFloat(hourMatch[1]) / 8;
    return sum;
  }, 0);

  return {
    total,
    completed,
    inProgress,
    stalled,
    todo,
    completionRate,
    startDate,
    endDate,
    totalWorkloadDays: Math.round(totalTimeDays * 10) / 10,
  };
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── component ─────────────────────────────────────────────────────────────────

interface PreviewDashboardProps {
  tasks: Task[];
  categoryName: string;
}

export default function PreviewDashboard({ tasks, categoryName }: PreviewDashboardProps) {
  const metrics = computeMetrics(tasks);
  const grouped = buildGroupedRows(tasks);

  return (
    <div className="flex-1 overflow-y-auto" style={{ background: 'var(--background)' }}>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 pb-28 space-y-8">
        {/* ── header ── */}
        <header className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
              Preview
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
              <BarChart3 size={10} />
              Public share view
            </span>
          </div>
          <h2
            className="text-[22px] sm:text-2xl font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}
          >
            {categoryName}
          </h2>
        </header>

        {/* ── metric cards ── */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <MetricCard icon={<ListTodo size={20} strokeWidth={1.75} />} label="Total Tasks" value={metrics.total} color="var(--primary)" />
          <MetricCard icon={<CheckCircle2 size={20} strokeWidth={1.75} />} label="Completed" value={metrics.completed} color="var(--success)" />
          <MetricCard icon={<TrendingUp size={20} strokeWidth={1.75} />} label="In Progress" value={metrics.inProgress} color="var(--warning)" />
          <MetricCard icon={<Pause size={20} strokeWidth={1.75} />} label="Stalled" value={metrics.stalled} color="var(--purple)" />
          <MetricCard icon={<Clock size={20} strokeWidth={1.75} />} label="Completion" value={`${metrics.completionRate}%`} color="var(--cyan)" />
        </section>

        {/* ── date / workload cards ── */}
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

        {/* ── progress bar ── */}
        <section className="rounded-2xl p-5 sm:p-6 glass-surface-strong">
          <h2 className="text-[15px] font-semibold mb-4 tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Progress overview
          </h2>
          <ProgressBar {...metrics} />
        </section>

        {/* ── project task list with grouping ── */}
        <section className="rounded-2xl overflow-hidden glass-surface border border-[var(--border-color)]">
          <div className="px-5 py-3.5 border-b border-[var(--border-color)]" style={{ background: 'var(--card-bg-solid)' }}>
            <h2 className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Tasks ({tasks.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr
                  className="text-left border-b border-[var(--border-color)]"
                  style={{
                    color: 'var(--text-secondary)',
                    background: 'color-mix(in srgb, var(--card-bg-solid) 92%, var(--primary) 8%)',
                  }}
                >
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
                {grouped.map((t, i) => (
                  <tr
                    key={t.id + String(i)}
                    className="border-t border-[var(--border-color)] transition-colors hover:bg-[var(--row-hover)]"
                    style={{ borderColor: 'var(--border-color)' }}
                  >
                    <td className="px-5 py-2.5 tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      {i + 1}
                    </td>

                    {t.monthRowSpan > 0 ? (
                      <td
                        rowSpan={t.monthRowSpan}
                        className="px-5 py-2.5 align-top border-r border-[var(--border-color)] min-w-[120px] max-w-[160px]"
                        style={{
                          color: 'var(--text-primary)',
                          background: 'color-mix(in srgb, var(--card-bg-solid) 88%, var(--primary) 6%)',
                        }}
                      >
                        <div className="flex flex-col gap-0.5">
                          <span className="font-semibold leading-tight">{t.monthPrimary}</span>
                          <span className="text-[11px] font-medium leading-snug" style={{ color: 'var(--text-secondary)' }}>
                            {t.monthSecondary}
                          </span>
                        </div>
                      </td>
                    ) : null}

                    <td
                      className="px-5 py-2.5 font-medium max-w-[280px]"
                      style={{ color: 'var(--text-primary)' }}
                      title={t.title}
                    >
                      <div className="flex items-center">
                        {t.guides.map((g, gi) => (
                          <div key={gi} className="tree-guide shrink-0 relative" style={{ width: 22, minHeight: 28 }}>
                            {g === 'line' && <div className="tree-vline" style={{ left: 10 }} />}
                            {g === 'branch' && <><div className="tree-vline" style={{ left: 10 }} /><div className="tree-hline" style={{ left: 10, width: 12 }} /></>}
                            {g === 'last' && <><div className="tree-vline-half" style={{ left: 10 }} /><div className="tree-hline" style={{ left: 10, width: 12 }} /></>}
                          </div>
                        ))}
                        <span className="truncate">{t.title}</span>
                      </div>
                    </td>

                    <td className="px-5 py-2.5">
                      <span className="flex items-center gap-1.5">
                        <StatusDot status={t.status} /> {t.status}
                      </span>
                    </td>

                    <td className="px-5 py-2.5">
                      <PriorityBadge priority={t.priority} />
                    </td>

                    <td
                      className="px-5 py-2.5 max-w-[160px] truncate"
                      style={{ color: 'var(--text-secondary)' }}
                      title={(t.assignees || '').trim() || undefined}
                    >
                      {(t.assignees || '').trim() || '—'}
                    </td>

                    <td className="px-5 py-2.5 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {t.estimate_deadline || t.end_date || '—'}
                    </td>
                  </tr>
                ))}

                {tasks.length === 0 && (
                  <tr>
                    <td
                      colSpan={7}
                      className="text-center py-10 text-[13px]"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      No tasks in this view.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
