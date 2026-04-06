import {
  differenceInCalendarDays,
  endOfDay,
  format,
  isValid,
  max as dfMax,
  min as dfMin,
  parseISO,
  startOfWeek,
  startOfDay,
  addDays,
} from 'date-fns';
import type { Category, Task } from '@/types';

export type TaskStatus = Task['status'];

const STATUSES: TaskStatus[] = ['Todo', 'In process', 'Stalled', 'Completed'];

/** Same as backend `computeTaskMetrics` — DD/MM/YYYY local calendar date. */
export function parseDMY(s: string | null | undefined): Date | null {
  if (!s || typeof s !== 'string') return null;
  const parts = s.trim().split('/');
  if (parts.length !== 3) return null;
  const d = Number(parts[0]);
  const m = Number(parts[1]);
  const y = Number(parts[2]);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  return isValid(dt) ? dt : null;
}

export function parseTaskTimestamp(s: string | null | undefined): Date | null {
  if (!s || typeof s !== 'string') return null;
  const t = s.trim();
  let iso = t.includes('T') ? t : t.replace(' ', 'T');
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso)) iso += 'Z';
  try {
    const d = parseISO(iso);
    return isValid(d) ? d : null;
  } catch {
    return null;
  }
}

/** Split assignees string into tokens (comma or semicolon). */
export function taskAssigneeTokens(task: Task): string[] {
  const raw = task.assignees?.trim();
  if (!raw) return [];
  return raw.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
}

export function taskProjectLabel(task: Task, catById: Map<string, Category>): string {
  const wf = task.work_for?.trim();
  if (wf) return wf;
  if (task.category_id) {
    const c = catById.get(task.category_id);
    if (c) return c.name;
  }
  return 'Uncategorized';
}

export function isTaskOverdue(task: Task, now: Date): boolean {
  if (task.status === 'Completed') return false;
  const dl = parseDMY(task.estimate_deadline);
  if (!dl) return false;
  return endOfDay(dl) < now;
}

export function daysUntilDeadline(task: Task, now: Date): number | null {
  const dl = parseDMY(task.estimate_deadline);
  if (!dl) return null;
  return differenceInCalendarDays(startOfDay(dl), startOfDay(now));
}

/** Non-completed tasks with deadline before end of today. */
export function overdueTasks(tasks: Task[], now: Date): Task[] {
  return tasks.filter((t) => isTaskOverdue(t, now));
}

export interface ExecutiveSummary {
  totalTasks: number;
  activeTasks: number;
  overdueCount: number;
  completedCount: number;
  completionPct: number;
  importantOpen: number;
  projectsAtRisk: number;
  topProjectByTasks: { name: string; count: number } | null;
  topProjectByOverdueRate: { name: string; ratePct: number; overdue: number; total: number } | null;
  overloadedProject: { name: string; activeCount: number } | null;
  topBlockerTask: { id: string; title: string; reason: string } | null;
}

export interface StatusBreakdown {
  status: TaskStatus;
  count: number;
  pct: number;
}

export interface ProjectWorkload {
  name: string;
  total: number;
  active: number;
  completed: number;
  overdue: number;
  overdueRatePct: number;
}

export interface DueBucketRow {
  label: string;
  count: number;
}

export interface PriorityStatusCell {
  priority: Task['priority'];
  status: TaskStatus;
  count: number;
}

export interface TopIssue {
  id: string;
  title: string;
  detail: string;
  severity: 'high' | 'medium';
}

export interface WeeklyActivityPoint {
  weekLabel: string;
  weekStart: string;
  created: number;
  completed: number;
}

export interface ForecastSummary {
  openTasks: number;
  avgCompletedPerWeek: number;
  weeksToClearOpen: number | null;
  note: string;
}

export interface BurndownPoint {
  label: string;
  remainingOpen: number;
}

export interface AssigneeWorkload {
  name: string;
  total: number;
  active: number;
  overdue: number;
}

export interface DashboardMetrics {
  executive: ExecutiveSummary;
  statusBreakdown: StatusBreakdown[];
  stallRatePct: number;
  byProject: ProjectWorkload[];
  treemapData: { name: string; size: number }[];
  dueBuckets: DueBucketRow[];
  /** Explains how due-date buckets count only future deadlines; past due is separate. */
  dueBucketsNote: string;
  onTimeProxyPct: number | null;
  avgDelayDaysCompleted: number | null;
  priorityByStatus: PriorityStatusCell[];
  projectByStatusHeatmap: { project: string; status: TaskStatus; count: number }[];
  priorityByStatusHeatmap: { priority: Task['priority']; status: TaskStatus; count: number }[];
  topIssues: TopIssue[];
  weeklyActivity: WeeklyActivityPoint[];
  burndownHeuristic: BurndownPoint[];
  forecast: ForecastSummary;
  riskAlerts: string[];
  byAssignee: AssigneeWorkload[];
}

function countByProject(tasks: Task[], catById: Map<string, Category>): Map<string, Task[]> {
  const m = new Map<string, Task[]>();
  for (const t of tasks) {
    const label = taskProjectLabel(t, catById);
    if (!m.has(label)) m.set(label, []);
    m.get(label)!.push(t);
  }
  return m;
}

function countByAssignee(tasks: Task[]): Map<string, Task[]> {
  const m = new Map<string, Task[]>();
  for (const t of tasks) {
    const tokens = taskAssigneeTokens(t);
    if (tokens.length === 0) {
      const k = 'Unassigned';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(t);
    } else {
      for (const name of tokens) {
        if (!m.has(name)) m.set(name, []);
        m.get(name)!.push(t);
      }
    }
  }
  return m;
}

export function computeDashboardMetrics(tasks: Task[], categories: Category[], now = new Date()): DashboardMetrics {
  const catById = new Map(categories.map((c) => [c.id, c]));
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const active = tasks.filter((t) => t.status !== 'Completed').length;
  const overdueList = overdueTasks(tasks, now);
  const overdueCount = overdueList.length;
  const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const importantOpen = tasks.filter((t) => t.priority === 'Important' && t.status !== 'Completed').length;

  const byProjMap = countByProject(tasks, catById);
  const byProject: ProjectWorkload[] = Array.from(byProjMap.entries()).map(([name, list]) => {
    const od = list.filter((t) => isTaskOverdue(t, now));
    const act = list.filter((t) => t.status !== 'Completed').length;
    const cmp = list.filter((t) => t.status === 'Completed').length;
    const rate = list.length > 0 ? Math.round((od.length / list.length) * 100) : 0;
    return { name, total: list.length, active: act, completed: cmp, overdue: od.length, overdueRatePct: rate };
  });
  byProject.sort((a, b) => b.total - a.total);

  const topProjectByTasks = byProject.length ? { name: byProject[0].name, count: byProject[0].total } : null;

  const withOverdueRate = byProject.filter((p) => p.total >= 2);
  const topProjectByOverdueRate = withOverdueRate.length
    ? withOverdueRate.reduce((a, b) => (b.overdueRatePct > a.overdueRatePct ? b : a))
    : null;
  const topProj = topProjectByOverdueRate
    ? {
        name: topProjectByOverdueRate.name,
        ratePct: topProjectByOverdueRate.overdueRatePct,
        overdue: topProjectByOverdueRate.overdue,
        total: topProjectByOverdueRate.total,
      }
    : null;

  const overloadedProject = byProject.length
    ? byProject.reduce((a, b) => (b.active > a.active ? b : a))
    : null;

  const projectsAtRisk = byProject.filter(
    (p) => p.total >= 3 && (p.overdueRatePct >= 20 || (p.overdue >= 2 && p.overdueRatePct >= 10)),
  ).length;

  const stalledCount = tasks.filter((t) => t.status === 'Stalled').length;
  const stallRatePct = active > 0 ? Math.round((stalledCount / active) * 100) : 0;

  const statusBreakdown: StatusBreakdown[] = STATUSES.map((status) => {
    const count = tasks.filter((t) => t.status === status).length;
    return { status, count, pct: total > 0 ? Math.round((count / total) * 100) : 0 };
  });

  const nonDone = tasks.filter((t) => t.status !== 'Completed');
  const overdueActive = nonDone.filter((t) => isTaskOverdue(t, now)).length;
  const dueNext0to1 = nonDone.filter((t) => {
    const d = daysUntilDeadline(t, now);
    return d !== null && d >= 0 && d <= 1;
  }).length;
  const dueNext2to7 = nonDone.filter((t) => {
    const d = daysUntilDeadline(t, now);
    return d !== null && d >= 2 && d <= 7;
  }).length;
  const dueNext8to30 = nonDone.filter((t) => {
    const d = daysUntilDeadline(t, now);
    return d !== null && d >= 8 && d <= 30;
  }).length;
  const noDeadlineActive = nonDone.filter((t) => !parseDMY(t.estimate_deadline)).length;

  const dueBuckets: DueBucketRow[] = [
    { label: 'Past due', count: overdueActive },
    { label: 'Due in 0–1d', count: dueNext0to1 },
    { label: 'Due in 2–7d', count: dueNext2to7 },
    { label: 'Due in 8–30d', count: dueNext8to30 },
    { label: 'No deadline', count: noDeadlineActive },
  ];
  const dueBucketsNote =
    '“Past due” = not completed & deadline before today. Other columns count only future due dates (not overlapping with past due).';

  const completedWithDeadline = tasks.filter((t) => t.status === 'Completed' && parseDMY(t.estimate_deadline));
  let onTime = 0;
  let lateSum = 0;
  let lateN = 0;
  for (const t of completedWithDeadline) {
    const dl = parseDMY(t.estimate_deadline)!;
    const doneAt = parseTaskTimestamp(t.updated_at) ?? now;
    const daysLate = differenceInCalendarDays(startOfDay(doneAt), startOfDay(dl));
    if (daysLate <= 0) onTime++;
    else {
      lateSum += daysLate;
      lateN++;
    }
  }
  const onTimeProxyPct =
    completedWithDeadline.length > 0 ? Math.round((onTime / completedWithDeadline.length) * 100) : null;
  const avgDelayDaysCompleted = lateN > 0 ? Math.round((lateSum / lateN) * 10) / 10 : null;

  const priorities: Task['priority'][] = ['Important', 'Normal', 'Low'];
  const priorityByStatus: PriorityStatusCell[] = [];
  for (const pr of priorities) {
    for (const st of STATUSES) {
      const count = tasks.filter((t) => t.priority === pr && t.status === st).length;
      priorityByStatus.push({ priority: pr, status: st, count });
    }
  }

  const topProjects = byProject.slice(0, 8).map((p) => p.name);
  const projectByStatusHeatmap: { project: string; status: TaskStatus; count: number }[] = [];
  for (const proj of topProjects) {
    const list = byProjMap.get(proj) ?? [];
    for (const st of STATUSES) {
      projectByStatusHeatmap.push({
        project: proj,
        status: st,
        count: list.filter((t) => t.status === st).length,
      });
    }
  }

  const priorityByStatusHeatmap = priorityByStatus;

  const treemapData = byProject.slice(0, 12).map((p) => ({ name: p.name, size: p.total }));

  const assigneeMap = countByAssignee(tasks);
  const byAssignee: AssigneeWorkload[] = Array.from(assigneeMap.entries()).map(([name, list]) => ({
    name,
    total: list.length,
    active: list.filter((t) => t.status !== 'Completed').length,
    overdue: list.filter((t) => isTaskOverdue(t, now)).length,
  }));
  byAssignee.sort((a, b) => b.active - a.active || b.total - a.total);

  const issueCandidates: TopIssue[] = [];
  for (const t of tasks) {
    if (t.status === 'Completed') continue;
    if (t.priority === 'Important' && isTaskOverdue(t, now)) {
      issueCandidates.push({
        id: t.id,
        title: t.title,
        detail: 'Important · overdue',
        severity: 'high',
      });
    } else if (t.priority === 'Important' && t.status === 'Stalled') {
      issueCandidates.push({
        id: t.id,
        title: t.title,
        detail: 'Important · stalled',
        severity: 'high',
      });
    } else if (daysUntilDeadline(t, now) !== null && daysUntilDeadline(t, now)! <= 1) {
      issueCandidates.push({
        id: t.id,
        title: t.title,
        detail: 'Due within 24h',
        severity: 'medium',
      });
    }
  }
  for (const t of tasks) {
    if (t.status !== 'In process') continue;
    const up = parseTaskTimestamp(t.updated_at);
    if (!up) continue;
    if (differenceInCalendarDays(now, up) >= 14) {
      issueCandidates.push({
        id: t.id,
        title: t.title,
        detail: `In process · no update ${differenceInCalendarDays(now, up)}d`,
        severity: 'medium',
      });
    }
  }

  issueCandidates.sort((a, b) => {
    const o = (s: TopIssue['severity']) => (s === 'high' ? 0 : 1);
    if (o(a.severity) !== o(b.severity)) return o(a.severity) - o(b.severity);
    return a.title.localeCompare(b.title);
  });
  const seen = new Set<string>();
  const topIssues: TopIssue[] = [];
  for (const i of issueCandidates) {
    if (seen.has(i.id)) continue;
    seen.add(i.id);
    topIssues.push(i);
    if (topIssues.length >= 5) break;
  }

  let topBlockerTask: ExecutiveSummary['topBlockerTask'] = null;
  const stalledImp = tasks.find((t) => t.status === 'Stalled' && t.priority === 'Important');
  const overdueImp = tasks.find((t) => isTaskOverdue(t, now) && t.priority === 'Important');
  if (overdueImp) {
    topBlockerTask = { id: overdueImp.id, title: overdueImp.title, reason: 'Important & overdue' };
  } else if (stalledImp) {
    topBlockerTask = { id: stalledImp.id, title: stalledImp.title, reason: 'Important & stalled' };
  } else {
    const od = overdueList[0];
    if (od) topBlockerTask = { id: od.id, title: od.title, reason: 'Overdue' };
  }

  const executive: ExecutiveSummary = {
    totalTasks: total,
    activeTasks: active,
    overdueCount,
    completedCount: completed,
    completionPct,
    importantOpen,
    projectsAtRisk,
    topProjectByTasks,
    topProjectByOverdueRate: topProj,
    overloadedProject: overloadedProject && overloadedProject.active > 0
      ? { name: overloadedProject.name, activeCount: overloadedProject.active }
      : null,
    topBlockerTask,
  };

  const taskDates = tasks.map((t) => parseTaskTimestamp(t.created_at)).filter(Boolean) as Date[];
  const minCreated = taskDates.length ? dfMin(taskDates) : now;
  const weekEnd = startOfWeek(now, { weekStartsOn: 1 });
  const twelveWeeksAgo = startOfWeek(addDays(now, -11 * 7), { weekStartsOn: 1 });
  const dataStart = startOfWeek(dfMin([minCreated, twelveWeeksAgo]), { weekStartsOn: 1 });
  const weekCursor = dataStart.getTime() <= weekEnd.getTime() ? dataStart : weekEnd;
  const weeklyActivity: WeeklyActivityPoint[] = [];
  for (let d = weekCursor.getTime(); d <= weekEnd.getTime(); d += 7 * 86400000) {
    const ws = new Date(d);
    const we = addDays(ws, 7);
    const weekLabel = format(ws, 'MMM d');
    const created = tasks.filter((t) => {
      const c = parseTaskTimestamp(t.created_at);
      return c && c >= ws && c < we;
    }).length;
    const completedN = tasks.filter((t) => {
      if (t.status !== 'Completed') return false;
      const u = parseTaskTimestamp(t.updated_at);
      return u && u >= ws && u < we;
    }).length;
    weeklyActivity.push({ weekLabel, weekStart: ws.toISOString(), created, completed: completedN });
  }
  if (weeklyActivity.length === 0) {
    weeklyActivity.push({ weekLabel: format(now, 'MMM d'), weekStart: startOfWeek(now, { weekStartsOn: 1 }).toISOString(), created: 0, completed: 0 });
  }

  const recentWeeks = weeklyActivity.slice(-4);
  const sumCompleted = recentWeeks.reduce((s, w) => s + w.completed, 0);
  const avgCompletedPerWeek = recentWeeks.length ? sumCompleted / recentWeeks.length : 0;
  const openTasks = active;
  const weeksToClearOpen =
    avgCompletedPerWeek > 0.001 ? Math.ceil(openTasks / avgCompletedPerWeek) : openTasks > 0 ? null : 0;

  const forecast: ForecastSummary = {
    openTasks,
    avgCompletedPerWeek: Math.round(avgCompletedPerWeek * 10) / 10,
    weeksToClearOpen: weeksToClearOpen === null ? null : weeksToClearOpen,
    note:
      avgCompletedPerWeek < 0.01 && openTasks > 0
        ? 'Not enough recent completions to estimate velocity; numbers are heuristic.'
        : 'Based on average tasks marked complete per week over the last few weeks (proxy, not story points).',
  };

  const deadlines = tasks.map((t) => parseDMY(t.estimate_deadline)).filter(Boolean) as Date[];
  const horizon = deadlines.length ? dfMax(deadlines) : addDays(now, 28);
  const burndownHeuristic: BurndownPoint[] = [];
  const horizonStart = startOfWeek(dfMin([minCreated, now]), { weekStartsOn: 1 });
  const weekMs = 7 * 86400000;
  for (let d = horizonStart.getTime(), n = 0; d <= horizon.getTime() && n < 14; d += weekMs, n++) {
    const weekEnd = new Date(d + weekMs - 1);
    const remainingOpen = tasks.filter((t) => {
      const created = parseTaskTimestamp(t.created_at);
      if (created && created > weekEnd) return false;
      if (t.status !== 'Completed') return true;
      const done = parseTaskTimestamp(t.updated_at);
      return !done || done > weekEnd;
    }).length;
    burndownHeuristic.push({ label: format(new Date(d), 'MMM d'), remainingOpen });
  }
  if (burndownHeuristic.length === 0) {
    burndownHeuristic.push({ label: format(now, 'MMM d'), remainingOpen: active });
  }

  const riskAlerts: string[] = [];
  if (stallRatePct > 15) {
    riskAlerts.push(`Stall rate is ${stallRatePct}% of active work (≥15% threshold — review blocked/stalled work).`);
  }
  const stalledRatio = total > 0 ? stalledCount / total : 0;
  if (stalledRatio > 0.1) {
    riskAlerts.push(`Stalled tasks are ${Math.round(stalledRatio * 100)}% of all tasks (≥10% warning).`);
  }
  if (overdueCount > 0 && total > 0 && overdueCount / total > 0.2) {
    riskAlerts.push('Overdue tasks exceed 20% of backlog — schedule risk.');
  }

  return {
    executive,
    statusBreakdown,
    stallRatePct,
    byProject,
    treemapData,
    dueBuckets,
    dueBucketsNote,
    onTimeProxyPct,
    avgDelayDaysCompleted,
    priorityByStatus,
    projectByStatusHeatmap,
    priorityByStatusHeatmap,
    topIssues,
    weeklyActivity,
    burndownHeuristic,
    forecast,
    riskAlerts,
    byAssignee,
  };
}

export function heatmapIntensity(count: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(1, count / max);
}
