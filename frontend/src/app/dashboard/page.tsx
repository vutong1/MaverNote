'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  LayoutDashboard,
  AlertTriangle,
  RefreshCw,
  Settings,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  Area,
  AreaChart,
  Treemap,
  Cell,
} from 'recharts';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import NavWordmark from '@/components/NavWordmark';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import { useEntityChangeListener } from '@/lib/use-entity-change';
import { chartFillByIndex } from '@/lib/chart-palette';
import {
  heatmapIntensity,
  type TaskStatus,
} from '@/lib/dashboard-metrics';

function HeroStat({
  label,
  value,
  sub,
  accent = 'default',
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: 'default' | 'warning' | 'danger' | 'success';
}) {
  const accentStyle =
    accent === 'warning'
      ? { color: 'var(--warning)' }
      : accent === 'danger'
        ? { color: '#ff3b30' }
        : accent === 'success'
          ? { color: 'var(--success)' }
          : { color: 'var(--text-primary)' };
  return (
    <div
      className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5 sm:p-6"
      style={{ boxShadow: '0 1px 2px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}
    >
      <div className="text-[12px] font-medium text-mav-tertiary">{label}</div>
      <div className="mt-2 text-3xl sm:text-[2rem] font-medium tabular-nums tracking-tight" style={accentStyle}>
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[13px] text-mav-secondary">{sub}</div>}
    </div>
  );
}

function CompactStat({
  label,
  value,
  sub,
  accent = 'default',
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: 'default' | 'warning' | 'danger' | 'success';
}) {
  const accentStyle =
    accent === 'warning'
      ? { color: 'var(--warning)' }
      : accent === 'danger'
        ? { color: '#ff3b30' }
        : accent === 'success'
          ? { color: 'var(--success)' }
          : { color: 'var(--text-primary)' };
  return (
    <div className="rounded-xl border border-[var(--border-color)] bg-[var(--sidebar-hover)] px-4 py-3 min-w-0">
      <div className="text-[11px] font-medium text-mav-tertiary truncate">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums truncate" style={accentStyle}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-mav-secondary truncate mt-0.5">{sub}</div>}
    </div>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5 sm:p-6"
      style={{ boxShadow: '0 1px 3px color-mix(in srgb, var(--text-primary) 5%, transparent)' }}
    >
      <h2 className="text-[15px] font-semibold text-mav-primary tracking-tight">{title}</h2>
      {description && <p className="mt-1 text-[13px] text-mav-tertiary leading-relaxed">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

const STATUS_ORDER: TaskStatus[] = ['Todo', 'In process', 'Stalled', 'Completed'];

export default function DashboardPage() {
  return <AuthGuard><DashboardInner /></AuthGuard>;
}

function DashboardInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [metrics, setMetrics] = useState<import('@/types').ServerDashboardMetrics | null>(null);
  const [stats, setStats] = useState<{
    total: number;
    completed: number;
    inProgress: number;
    stalled: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false);
      setMetrics(null);
      setStats(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [m, s] = await Promise.all([api.dashboardMetrics(workspaceId), api.stats(workspaceId)]);
      setMetrics(m);
      setStats(s);
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'task' || msg.entity_type === 'category') load();
  });

  const barData = useMemo(
    () =>
      (metrics?.byProject ?? []).slice(0, 10).map((p, i) => ({
        name: p.name.length > 14 ? `${p.name.slice(0, 12)}…` : p.name,
        full: p.name,
        count: p.total,
        fill: chartFillByIndex(i),
      })),
    [metrics?.byProject],
  );

  const treemapPayload = useMemo(() => {
    const raw = metrics?.treemapData?.length ? metrics.treemapData : [{ name: 'No data', size: 1 }];
    const children = raw.map((item, i) => ({
      ...item,
      fill: chartFillByIndex(i),
    }));
    return [
      {
        name: 'Projects',
        children,
        fill: 'transparent',
        stroke: 'transparent',
      },
    ];
  }, [metrics?.treemapData]);

  const projectHeatMax = useMemo(
    () => Math.max(1, ...(metrics?.projectByStatusHeatmap ?? []).map((h) => h.count)),
    [metrics?.projectByStatusHeatmap],
  );

  const priorityHeatMax = useMemo(
    () => Math.max(1, ...(metrics?.priorityByStatusHeatmap ?? []).map((h) => h.count)),
    [metrics?.priorityByStatusHeatmap],
  );

  const bp = metrics?.byProject ?? [];
  const topProjectByOverdueRate = useMemo(() => {
    const eligible = bp.filter((p) => p.total >= 2 && p.overdueRatePct > 0);
    return eligible.length > 0 ? eligible.reduce((a, b) => (b.overdueRatePct > a.overdueRatePct ? b : a)) : null;
  }, [bp]);
  const overloadedProject = useMemo(() => {
    const active = bp.filter((p) => p.active > 0);
    return active.length > 0 ? active.reduce((a, b) => (b.active > a.active ? b : a)) : null;
  }, [bp]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--background)]">
        <div className="flex items-center gap-3 text-mav-secondary">
          <RefreshCw size={20} className="animate-spin" aria-hidden />
          <span className="text-sm font-medium">Loading dashboard…</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[var(--background)] px-6">
        <p className="text-sm text-mav-secondary">{error}</p>
        <button
          type="button"
          onClick={() => load()}
          className="btn-apple-primary text-sm px-4 py-2 rounded-lg"
        >
          Retry
        </button>
        <Link href={getWorkspaceUrl(currentWorkspace)} className="text-sm font-medium text-[var(--primary)]">
          Back to tasks
        </Link>
      </div>
    );
  }

  const ex = metrics?.executive ?? { totalTasks: 0, activeTasks: 0, overdueCount: 0, completedCount: 0, completionPct: 0, importantOpen: 0, projectsAtRisk: 0, topProjectByTasks: null };

  return (
    <div className="min-h-screen bg-[var(--background)] text-mav-primary">
      <header
        className="sticky top-0 z-10 border-b border-[var(--border-color)]"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)' }}
      >
        <div className="relative flex items-center justify-between px-4 sm:px-6 py-3 max-w-[1280px] mx-auto w-full">
          <NavWordmark />
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={getWorkspaceUrl(currentWorkspace)}
              className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors shrink-0"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Back to tasks"
            >
              <ArrowLeft size={18} />
            </Link>
            <div className="flex items-center gap-2 min-w-0">
              <LayoutDashboard size={20} className="text-[var(--primary)] shrink-0" aria-hidden />
              <div className="min-w-0">
                <h1 className="text-[17px] sm:text-[18px] font-semibold truncate tracking-tight" style={{ letterSpacing: '-0.02em' }}>
                  Overview
                </h1>
                <p className="text-[12px] text-mav-tertiary truncate">
                  Tasks, deadlines, and workload — at a glance
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => load()}
              className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="Refresh"
            >
              <RefreshCw size={17} />
            </button>
            <Link
              href="/settings"
              className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors inline-flex"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="Settings"
            >
              <Settings size={17} />
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto w-full px-4 sm:px-6 py-8 sm:py-10 space-y-8 sm:space-y-10">
        {stats && (
          <p className="text-[13px] text-mav-secondary">
            Synced · {stats.total} tasks · {stats.inProgress} in progress · {stats.stalled} stalled · {stats.completed}{' '}
            done
          </p>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <HeroStat label="Total tasks" value={ex.totalTasks} />
          <HeroStat label="Active" value={ex.activeTasks} sub="Open work" />
          <HeroStat
            label="Overdue"
            value={ex.overdueCount}
            accent={ex.overdueCount > 0 ? 'danger' : 'default'}
            sub="Past deadline"
          />
          <HeroStat label="Done" value={`${ex.completionPct}%`} accent="success" sub={`${ex.completedCount} completed`} />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
          <CompactStat label="Important (open)" value={ex.importantOpen} accent={ex.importantOpen > 0 ? 'warning' : 'default'} />
          <CompactStat label="Projects at risk" value={ex.projectsAtRisk} sub="Heuristic" />
          {ex.topProjectByTasks && (
            <CompactStat label="Largest project" value={ex.topProjectByTasks.count} sub={ex.topProjectByTasks.name} />
          )}
          {topProjectByOverdueRate && (
            <CompactStat
              label="Worst overdue %"
              value={`${topProjectByOverdueRate.overdueRatePct}%`}
              sub={topProjectByOverdueRate.name}
              accent="warning"
            />
          )}
          {overloadedProject && (
            <CompactStat label="Heaviest load" value={overloadedProject.active} sub={overloadedProject.name} />
          )}
        </div>

        <SectionCard
          title="Needs attention"
          description="Ranked from overdue / important signals. Jump to the main task list to act on them."
        >
          {(metrics?.topIssues ?? []).length === 0 ? (
            <p className="text-[14px] text-mav-tertiary">No flagged issues right now.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-color)] rounded-xl border border-[var(--border-color)] overflow-hidden bg-[var(--sidebar-hover)]">
              {(metrics?.topIssues ?? []).map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-4 px-4 py-3.5 bg-[var(--card-bg-solid)]">
                  <div className="min-w-0 flex items-start gap-3">
                    <AlertTriangle
                      size={16}
                      className={i.severity === 'high' ? 'text-[var(--danger)] shrink-0 mt-0.5' : 'text-[var(--warning)] shrink-0 mt-0.5'}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-mav-primary leading-snug">{i.title}</div>
                      <div className="text-[13px] text-mav-secondary mt-0.5">{i.detail}</div>
                    </div>
                  </div>
                  <Link href={getWorkspaceUrl(currentWorkspace)} className="text-[13px] font-medium text-[var(--primary)] shrink-0 whitespace-nowrap hover:underline">
                    Tasks
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Volume by project"
          description="Counts use project label from work_for or category. Treemap shows share of all tasks."
        >
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="h-[300px] sm:h-[320px] -mx-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 8, right: 8, left: 4, bottom: 48 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" opacity={0.5} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: 'var(--text-tertiary)' }}
                    axisLine={{ stroke: 'var(--border-color)' }}
                    tickLine={{ stroke: 'var(--border-color)' }}
                    interval={0}
                    angle={-30}
                    textAnchor="end"
                    height={70}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--text-secondary)' }}
                    axisLine={{ stroke: 'var(--border-color)' }}
                    tickLine={{ stroke: 'var(--border-color)' }}
                    allowDecimals={false}
                    width={36}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--card-bg-solid)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                    labelFormatter={(_, payload) => (payload[0]?.payload?.full as string) ?? ''}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} name="Tasks">
                    {barData.map((row, i) => (
                      <Cell key={`bar-${row.full}-${i}`} fill={row.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="h-[300px] sm:h-[320px] -mx-1">
              <ResponsiveContainer width="100%" height="100%">
                <Treemap
                  data={treemapPayload}
                  dataKey="size"
                  nameKey="name"
                  stroke="var(--border-color)"
                  aspectRatio={4 / 3}
                  isAnimationActive={false}
                />
              </ResponsiveContainer>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="Status mix"
          description={`Four statuses in MaverNote today. Stall rate (stalled ÷ active): ${metrics?.stallRatePct ?? 0}%${
            (metrics?.stallRatePct ?? 0) > 15 ? ' — above 15% guidance' : ''
          }.`}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(metrics?.statusBreakdown ?? []).map((s) => (
              <CompactStat key={s.status} label={s.status} value={s.count} sub={`${s.pct}% of all`} />
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Where work lives" description="Density = count. Scan rows and columns in one pass.">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div>
              <h3 className="text-[13px] font-semibold mb-2 text-mav-secondary">
                Project × status (top projects)
              </h3>
              <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr>
                      <th className="p-2 text-left bg-[var(--sidebar-bg)] border-b border-[var(--border-color)]">
                        Project
                      </th>
                      {STATUS_ORDER.map((st) => (
                        <th
                          key={st}
                          className="p-2 text-center bg-[var(--sidebar-bg)] border-b border-[var(--border-color)] whitespace-nowrap"
                        >
                          {st}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(new Set((metrics?.projectByStatusHeatmap ?? []).map((h) => h.project))).map((proj) => (
                      <tr key={proj}>
                        <td className="p-2 border-b border-[var(--border-color)] font-medium max-w-[120px] truncate">
                          {proj}
                        </td>
                        {STATUS_ORDER.map((st) => {
                          const cell = (metrics?.projectByStatusHeatmap ?? []).find(
                            (h) => h.project === proj && h.status === st,
                          );
                          const n = cell?.count ?? 0;
                          const a = heatmapIntensity(n, projectHeatMax);
                          return (
                            <td
                              key={st}
                              className="p-2 text-center border-b border-[var(--border-color)] tabular-nums font-semibold"
                              style={{
                                background: `color-mix(in srgb, var(--primary) ${Math.round(a * 85)}%, transparent)`,
                                color: a > 0.45 ? '#fff' : 'var(--text-primary)',
                              }}
                            >
                              {n}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <h3 className="text-[13px] font-semibold mb-2 text-mav-secondary">
                Priority × status
              </h3>
              <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr>
                      <th className="p-2 text-left bg-[var(--sidebar-bg)] border-b border-[var(--border-color)]">
                        Priority
                      </th>
                      {STATUS_ORDER.map((st) => (
                        <th
                          key={st}
                          className="p-2 text-center bg-[var(--sidebar-bg)] border-b border-[var(--border-color)]"
                        >
                          {st}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(['Important', 'Normal', 'Low'] as const).map((pr) => (
                      <tr key={pr}>
                        <td className="p-2 border-b border-[var(--border-color)] font-medium">{pr}</td>
                        {STATUS_ORDER.map((st) => {
                          const cell = (metrics?.priorityByStatusHeatmap ?? []).find(
                            (h) => h.priority === pr && h.status === st,
                          );
                          const n = cell?.count ?? 0;
                          const a = heatmapIntensity(n, priorityHeatMax);
                          return (
                            <td
                              key={st}
                              className="p-2 text-center border-b border-[var(--border-color)] tabular-nums font-semibold"
                              style={{
                                background: `color-mix(in srgb, var(--purple) ${Math.round(a * 80)}%, transparent)`,
                                color: a > 0.45 ? '#fff' : 'var(--text-primary)',
                              }}
                            >
                              {n}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="Deadlines"
          description={`${metrics?.dueBucketsNote ?? 'Deadline distribution of open tasks.'} On-time proxy: ${
            metrics?.onTimeProxyPct != null ? `${metrics.onTimeProxyPct}%` : 'n/a'
          } of completed tasks with deadline were finished on or before due date.${
            metrics?.avgDelayDaysCompleted != null ? ` Avg. delay when late: ${metrics.avgDelayDaysCompleted}d.` : ''
          }`}
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3">
            {(metrics?.dueBuckets ?? []).map((b) => (
              <CompactStat key={b.label} label={b.label} value={b.count} sub="Open work" />
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title="Trends"
          description="Weekly created vs completed (up to ~12 weeks). Completions use updated_at as proxy. Second chart: open workload by week (heuristic)."
        >
          <div className="h-[280px] sm:h-[300px] mb-8 -mx-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics?.weeklyActivity ?? []} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <defs>
                  <linearGradient id="fillCreated" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="fillDone" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--success)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--success)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" opacity={0.5} vertical={false} />
                <XAxis dataKey="weekLabel" tick={{ fontSize: 11, fill: 'var(--text-tertiary)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} allowDecimals={false} width={36} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--card-bg-solid)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Area type="monotone" dataKey="created" stroke="var(--primary)" fill="url(#fillCreated)" name="Created" />
                <Area type="monotone" dataKey="completed" stroke="var(--success)" fill="url(#fillDone)" name="Completed" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="h-[240px] sm:h-[260px] -mx-1">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={metrics?.burndownHeuristic ?? []} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" opacity={0.5} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-tertiary)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} allowDecimals={false} width={36} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--card-bg-solid)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Line type="monotone" dataKey="remainingOpen" stroke="var(--warning)" strokeWidth={2} dot={false} name="Open (est.)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="People & projects"
          description="Assignees column uses comma-separated names on each task. Unassigned groups tasks with no assignees."
        >
          <h3 className="text-[13px] font-semibold text-mav-secondary mb-2">By assignee</h3>
          <div className="overflow-x-auto rounded-xl border border-[var(--border-color)] mb-8">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-[var(--sidebar-bg)] border-b border-[var(--border-color)]">
                  <th className="text-left p-3 font-semibold">Assignee</th>
                  <th className="text-right p-3 font-semibold">Tasks</th>
                  <th className="text-right p-3 font-semibold">Active</th>
                  <th className="text-right p-3 font-semibold">Overdue</th>
                </tr>
              </thead>
              <tbody>
                {(metrics?.byAssignee ?? []).slice(0, 20).map((row) => (
                  <tr key={row.name} className="border-b border-[var(--border-color)]">
                    <td className="p-3 font-medium max-w-[220px] truncate">{row.name}</td>
                    <td className="p-3 text-right tabular-nums">{row.total}</td>
                    <td className="p-3 text-right tabular-nums">{row.active}</td>
                    <td className="p-3 text-right tabular-nums">{row.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="text-[13px] font-semibold text-mav-secondary mb-2">By project</h3>
          <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-[var(--sidebar-bg)] border-b border-[var(--border-color)]">
                  <th className="text-left p-3 font-semibold">Project</th>
                  <th className="text-right p-3 font-semibold">Total</th>
                  <th className="text-right p-3 font-semibold">Active</th>
                  <th className="text-right p-3 font-semibold">Done</th>
                  <th className="text-right p-3 font-semibold">Overdue</th>
                  <th className="text-right p-3 font-semibold">Overdue %</th>
                </tr>
              </thead>
              <tbody>
                {(metrics?.byProject ?? []).slice(0, 15).map((p) => (
                  <tr key={p.name} className="border-b border-[var(--border-color)]">
                    <td className="p-3 font-medium max-w-[200px] truncate">{p.name}</td>
                    <td className="p-3 text-right tabular-nums">{p.total}</td>
                    <td className="p-3 text-right tabular-nums">{p.active}</td>
                    <td className="p-3 text-right tabular-nums">{p.completed}</td>
                    <td className="p-3 text-right tabular-nums">{p.overdue}</td>
                    <td className="p-3 text-right tabular-nums">{p.overdueRatePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 pb-10">
          <SectionCard title="Risk signals" description="Rule-based flags from stall and overdue share.">
            {(metrics?.riskAlerts ?? []).length === 0 ? (
              <p className="text-[14px] text-mav-tertiary">No threshold alerts.</p>
            ) : (
              <ul className="space-y-3 text-[14px] text-mav-secondary leading-relaxed">
                {(metrics?.riskAlerts ?? []).map((r) => (
                  <li key={r} className="flex gap-2">
                    <span className="text-[var(--warning)] shrink-0">●</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Forecast" description={metrics?.forecast?.note ?? ''}>
            <ul className="text-[14px] space-y-2 text-mav-primary">
              <li>
                Open tasks: <strong className="font-semibold">{metrics?.forecast?.openTasks ?? 0}</strong>
              </li>
              <li>
                Avg. completed / week: <strong className="font-semibold">{metrics?.forecast?.avgCompletedPerWeek ?? 0}</strong>
              </li>
              <li>
                Est. weeks to clear backlog:{' '}
                <strong className="font-semibold">
                  {metrics?.forecast?.weeksToClearOpen == null ? '—' : metrics.forecast.weeksToClearOpen}
                </strong>
              </li>
            </ul>
          </SectionCard>
        </div>
      </main>
    </div>
  );
}
