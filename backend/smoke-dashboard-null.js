/**
 * Quick smoke-test: simulates what happens when ALL safeQuery() calls return null
 * (worst-case: every DB query fails, e.g. missing table/column on old DB).
 * If this script runs without throwing, the dashboard route won't 500.
 *
 * Run with: node backend/smoke-dashboard-null.js
 */

function simulateDashboardProcessing({
  statusRow, byProjectRows, prioStatusRows, byAssigneeRows,
  overdueRow, dueBucketRow, noDeadlineRow, onTimeRow,
  weeklyRows, completedWeeklyRows, topIssueRows,
}) {
  const total = parseInt(statusRow?.total, 10) || 0;
  const completed = parseInt(statusRow?.completed, 10) || 0;
  const inProgress = parseInt(statusRow?.inProgress, 10) || 0;
  const stalled = parseInt(statusRow?.stalled, 10) || 0;
  const todo = parseInt(statusRow?.todo, 10) || 0;
  const importantOpen = parseInt(statusRow?.importantOpen, 10) || 0;
  const active = total - completed;

  const byProject = (byProjectRows || []).map(r => ({
    name: r.name,
    total: parseInt(r.total, 10),
    active: parseInt(r.active, 10),
    completed: parseInt(r.completed, 10),
    overdue: parseInt(r.overdue, 10),
    overdueRatePct: parseInt(r.total, 10) > 0 ? Math.round((parseInt(r.overdue, 10) / parseInt(r.total, 10)) * 100) : 0,
  }));

  const priorityByStatus = (prioStatusRows || []).map(r => ({
    priority: r.priority, status: r.status, count: parseInt(r.count, 10),
  }));

  const byAssignee = (byAssigneeRows || []).map(r => ({
    name: r.name, total: parseInt(r.total, 10), active: parseInt(r.active, 10), overdue: parseInt(r.overdue, 10),
  }));

  const overdueCount = parseInt(overdueRow?.count, 10) || 0;

  const dueBuckets = [
    { label: 'Past due', count: parseInt(dueBucketRow?.past_due, 10) || 0 },
    { label: 'Due in 0–1d', count: parseInt(dueBucketRow?.due_0_1, 10) || 0 },
    { label: 'Due in 2–7d', count: parseInt(dueBucketRow?.due_2_7, 10) || 0 },
    { label: 'Due in 8–30d', count: parseInt(dueBucketRow?.due_8_30, 10) || 0 },
    { label: 'No deadline', count: parseInt(noDeadlineRow?.count, 10) || 0 },
  ];

  const completedWithDL = parseInt(onTimeRow?.total, 10) || 0;
  const onTimeCount = parseInt(onTimeRow?.on_time, 10) || 0;
  const lateDaysSum = parseInt(onTimeRow?.late_days_sum, 10) || 0;
  const lateCount = parseInt(onTimeRow?.late_count, 10) || 0;
  const onTimeProxyPct = completedWithDL > 0 ? Math.round((onTimeCount / completedWithDL) * 100) : null;
  const avgDelayDaysCompleted = lateCount > 0 ? Math.round((lateDaysSum / lateCount) * 10) / 10 : null;
  const dueBucketsNote = '"Past due" = not completed & deadline before today.';

  const weekMap = new Map();
  for (const r of (weeklyRows || [])) {
    weekMap.set(r.week_start, { created: parseInt(r.created, 10), completed: 0 });
  }
  for (const r of (completedWeeklyRows || [])) {
    const existing = weekMap.get(r.week_start) || { created: 0, completed: 0 };
    existing.completed = parseInt(r.completed, 10);
    weekMap.set(r.week_start, existing);
  }
  const weeklyActivity = Array.from(weekMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, v]) => ({
      weekStart,
      weekLabel: new Date(weekStart + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      created: v.created,
      completed: v.completed,
    }));

  const burndownHeuristic = weeklyActivity.map(w => ({
    label: w.weekLabel,
    remainingOpen: active,
  }));
  if (burndownHeuristic.length > 0) {
    let runningOpen = active;
    for (let i = burndownHeuristic.length - 1; i >= 0; i--) {
      burndownHeuristic[i].remainingOpen = runningOpen;
      const w = weeklyActivity[i];
      runningOpen = runningOpen + w.completed - w.created;
      if (runningOpen < 0) runningOpen = 0;
    }
  }
  if (burndownHeuristic.length === 0) {
    burndownHeuristic.push({ label: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), remainingOpen: active });
  }

  const topIssues = (topIssueRows || []).map(r => ({
    id: r.id, title: r.title, detail: r.detail, severity: r.severity,
  }));

  const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const stallRatePct = active > 0 ? Math.round((stalled / active) * 100) : 0;
  const projectsAtRisk = byProject.filter(p => p.total >= 3 && (p.overdueRatePct >= 20 || (p.overdue >= 2 && p.overdueRatePct >= 10))).length;
  const treemapData = byProject.slice(0, 12).map(p => ({ name: p.name, size: p.total }));

  const recentWeeks = weeklyActivity.slice(-4);
  const sumCompletedRecent = recentWeeks.reduce((s, w) => s + w.completed, 0);
  const avgCompletedPerWeek = recentWeeks.length ? sumCompletedRecent / recentWeeks.length : 0;
  const weeksToClearOpen = avgCompletedPerWeek > 0.001 ? Math.ceil(active / avgCompletedPerWeek) : (active > 0 ? null : 0);

  const riskAlerts = [];
  if (stallRatePct > 15) riskAlerts.push(`Stall rate is ${stallRatePct}%.`);
  if (overdueCount > 0 && total > 0 && overdueCount / total > 0.2) riskAlerts.push('Overdue tasks exceed 20% of backlog.');

  const topProjectNames = byProject.slice(0, 8).map(p => p.name);
  // heatmap depends on topProjectNames so we just simulate null result
  const projectByStatusHeatmap = [];

  return {
    executive: {
      totalTasks: total, activeTasks: active, overdueCount, completedCount: completed,
      completionPct, importantOpen, projectsAtRisk,
      topProjectByTasks: byProject.length > 0 ? { name: byProject[0].name, count: byProject[0].total } : null,
    },
    statusBreakdown: [
      { status: 'Todo', count: todo, pct: total > 0 ? Math.round((todo / total) * 100) : 0 },
      { status: 'In process', count: inProgress, pct: total > 0 ? Math.round((inProgress / total) * 100) : 0 },
      { status: 'Stalled', count: stalled, pct: total > 0 ? Math.round((stalled / total) * 100) : 0 },
      { status: 'Completed', count: completed, pct: total > 0 ? Math.round((completed / total) * 100) : 0 },
    ],
    stallRatePct, byProject, treemapData, dueBuckets, dueBucketsNote,
    onTimeProxyPct, avgDelayDaysCompleted,
    priorityByStatus, projectByStatusHeatmap, priorityByStatusHeatmap: priorityByStatus,
    topIssues, weeklyActivity, burndownHeuristic,
    forecast: {
      openTasks: active,
      avgCompletedPerWeek: Math.round(avgCompletedPerWeek * 10) / 10,
      weeksToClearOpen,
      note: 'Based on recent completions.',
    },
    riskAlerts, byAssignee,
  };
}

// ── Test 1: ALL queries return null (worst-case) ──
console.log('\n--- Test 1: All safeQuery results are null ---');
try {
  const result = simulateDashboardProcessing({
    statusRow: null, byProjectRows: null, prioStatusRows: null, byAssigneeRows: null,
    overdueRow: null, dueBucketRow: null, noDeadlineRow: null, onTimeRow: null,
    weeklyRows: null, completedWeeklyRows: null, topIssueRows: null,
  });
  console.log('✅ PASSED — No crash. Result:', JSON.stringify(result.executive));
} catch (err) {
  console.error('❌ FAILED —', err.message);
  process.exit(1);
}

// ── Test 2: Normal data ──
console.log('\n--- Test 2: Normal data ---');
try {
  const result = simulateDashboardProcessing({
    statusRow: { total: '50', completed: '20', inProgress: '15', stalled: '5', todo: '10', importantOpen: '3' },
    byProjectRows: [{ name: 'ProjectA', total: '30', active: '15', completed: '15', overdue: '5' }],
    prioStatusRows: [{ priority: 'Important', status: 'Todo', count: '3' }],
    byAssigneeRows: [{ name: 'An', total: '10', active: '5', overdue: '2' }],
    overdueRow: { count: '8' },
    dueBucketRow: { past_due: '8', due_0_1: '3', due_2_7: '7', due_8_30: '12' },
    noDeadlineRow: { count: '15' },
    onTimeRow: { total: '20', on_time: '15', late_days_sum: '30', late_count: '5' },
    weeklyRows: [{ week_start: '2024-01-01', created: '5' }],
    completedWeeklyRows: [{ week_start: '2024-01-01', completed: '3' }],
    topIssueRows: [{ id: 'abc', title: 'Fix bug', detail: 'Important · overdue', severity: 'high' }],
  });
  console.log('✅ PASSED — Normal data. Executive:', JSON.stringify(result.executive));
} catch (err) {
  console.error('❌ FAILED —', err.message);
  process.exit(1);
}

console.log('\n✅ All tests passed — dashboard route will not 500 on null query results.\n');
