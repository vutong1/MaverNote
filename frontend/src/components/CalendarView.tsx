'use client';

import { useState, useMemo } from 'react';
import { Task } from '@/types';
import { ChevronLeft, ChevronRight, X, Check, Clock } from 'lucide-react';

interface CalendarViewProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void | Promise<void>;
  onNavigateToTask?: (taskId: string) => void;
}

// ── date helpers ──────────────────────────────────────────────────────────────

/** Parse DD/MM/YYYY → Date (local midnight), returns null on failure. */
function parseTaskDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const parts = s.split('/');
  if (parts.length !== 3) return null;
  const [d, m, y] = parts.map(Number);
  if (!d || !m || !y) return null;
  const dt = new Date(y, m - 1, d);
  return isNaN(dt.getTime()) ? null : dt;
}

/** Midnight of a Date */
function midnight(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Number of calendar days between two dates (inclusive both) */
function daysBetween(a: Date, b: Date): number {
  return Math.round((midnight(b).getTime() - midnight(a).getTime()) / 86_400_000);
}

function getDaysInMonth(y: number, m: number) {
  return new Date(y, m + 1, 0).getDate();
}
function getFirstDayOfWeek(y: number, m: number) {
  return new Date(y, m, 1).getDay();
}

// ── colour palette ────────────────────────────────────────────────────────────

/** Stable colour per task id (hue bucket from uuid chars). */
const PALETTE = [
  { bg: '#3b82f6', text: '#fff' }, // blue
  { bg: '#f59e0b', text: '#fff' }, // amber
  { bg: '#8b5cf6', text: '#fff' }, // violet
  { bg: '#10b981', text: '#fff' }, // emerald
  { bg: '#ef4444', text: '#fff' }, // red
  { bg: '#06b6d4', text: '#fff' }, // cyan
  { bg: '#f97316', text: '#fff' }, // orange
  { bg: '#84cc16', text: '#fff' }, // lime
  { bg: '#ec4899', text: '#fff' }, // pink
  { bg: '#6366f1', text: '#fff' }, // indigo
];

function taskColor(taskId: string) {
  let h = 0;
  for (let i = 0; i < Math.min(taskId.length, 12); i++) h += taskId.charCodeAt(i);
  return PALETTE[h % PALETTE.length];
}

// ── static data ───────────────────────────────────────────────────────────────

const STATUS_TEXT_COLORS: Record<string, string> = {
  Completed: 'text-green-700 bg-green-50 border-green-200',
  'In process': 'text-amber-700 bg-amber-50 border-amber-200',
  Stalled: 'text-purple-700 bg-purple-50 border-purple-200',
  Todo: 'text-gray-600 bg-gray-50 border-gray-200',
};

const PRIORITY_COLORS: Record<string, string> = {
  Important: 'text-red-600 bg-red-50 border-red-200',
  Normal: 'text-green-600 bg-green-50 border-green-200',
  Low: 'text-gray-500 bg-gray-50 border-gray-200',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// ── types ─────────────────────────────────────────────────────────────────────

type DayPopupState = {
  year: number;
  month: number;
  day: number;
  tasks: Task[];
};

/**
 * Per-task computed span info for the calendar grid.
 * Multi-day tasks show a pill starting on their first visible day,
 * continuing through following days, and ending on their last day.
 */
type SpanRow = {
  task: Task;
  color: { bg: string; text: string };
  /** Which calendar row (0-based) this span occupies in the lane list */
  lane: number;
};

// ── helpers ───────────────────────────────────────────────────────────────────

/** Effective start date: prefer start_datetime, fall back to start_date, then null. */
function effectiveStart(task: Task): Date | null {
  const dt = task.start_datetime ? task.start_datetime.split(' ')[0] : '';
  return parseTaskDate(dt) ?? parseTaskDate(task.start_date) ?? null;
}

/** Effective end date: prefer estimate_deadline, fall back to end_date. */
function effectiveEnd(task: Task): Date | null {
  return parseTaskDate(task.estimate_deadline) ?? parseTaskDate(task.end_date) ?? null;
}

/**
 * Build a lane-assigned map of task spans for a calendar month.
 * Returns: dayKey → { spanRow, segmentKind }[]
 * segmentKind: 'single' | 'start' | 'middle' | 'end'
 */
function buildSpans(
  tasks: Task[],
  startDate: Date,
  endDate: Date
): Map<string, { spanRow: SpanRow; kind: 'single' | 'start' | 'middle' | 'end' }[]> {
  const periodStart = midnight(startDate);
  const periodEnd = midnight(endDate);

  // For each task compute its visible range clipped to this period
  type TaskRange = {
    task: Task;
    color: { bg: string; text: string };
    start: Date; // clipped
    end: Date;   // clipped
    startRaw: Date;
    endRaw: Date;
  };

  const ranges: TaskRange[] = [];

  for (const task of tasks) {
    const s = effectiveStart(task);
    const e = effectiveEnd(task);
    if (!s && !e) continue; // no anchor date → skip
    const rawStart = s ?? e!;
    const rawEnd = e ?? s!;
    if (rawEnd < rawStart) continue;

    // Clip to this period
    const clippedStart = rawStart < periodStart ? periodStart : rawStart;
    const clippedEnd = rawEnd > periodEnd ? periodEnd : rawEnd;
    if (clippedStart > periodEnd || clippedEnd < periodStart) continue;

    ranges.push({
      task,
      color: taskColor(task.id),
      start: clippedStart,
      end: clippedEnd,
      startRaw: rawStart,
      endRaw: rawEnd,
    });
  }

  // Sort: longest spans first, then by start date
  ranges.sort((a, b) => {
    const dA = daysBetween(a.start, a.end);
    const dB = daysBetween(b.start, b.end);
    if (dB !== dA) return dB - dA;
    return a.start.getTime() - b.start.getTime();
  });

  // Lane assignment: per-day occupancy
  const dayLane: Map<string, number[]> = new Map(); // dayKey → occupied lanes

  function dayKey(d: Date) {
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }

  const result = new Map<string, { spanRow: SpanRow; kind: 'single' | 'start' | 'middle' | 'end' }[]>();

  for (const r of ranges) {
    // Find the lowest free lane for all days in this range
    let lane = 0;
    outer: for (;;) {
      const cur = new Date(r.start);
      while (cur <= r.end) {
        const k = dayKey(cur);
        if ((dayLane.get(k) ?? []).includes(lane)) {
          lane++;
          continue outer;
        }
        cur.setDate(cur.getDate() + 1);
      }
      break;
    }

    // Reserve lane
    const cur = new Date(r.start);
    while (cur <= r.end) {
      const k = dayKey(cur);
      if (!dayLane.has(k)) dayLane.set(k, []);
      dayLane.get(k)!.push(lane);
      cur.setDate(cur.getDate() + 1);
    }

    const spanRow: SpanRow = { task: r.task, color: r.color, lane };
    const spanLen = daysBetween(r.start, r.end);

    // Fill result map
    const cur2 = new Date(r.start);
    let idx = 0;
    while (cur2 <= r.end) {
      const k = dayKey(cur2);
      if (!result.has(k)) result.set(k, []);

      let kind: 'single' | 'start' | 'middle' | 'end';
      if (spanLen === 0) kind = 'single';
      else if (idx === 0) kind = 'start';
      else if (idx === spanLen) kind = 'end';
      else kind = 'middle';

      result.get(k)!.push({ spanRow, kind });
      cur2.setDate(cur2.getDate() + 1);
      idx++;
    }
  }

  return result;
}

// ── component ─────────────────────────────────────────────────────────────────

export default function CalendarView({ tasks, onUpdateTask, onNavigateToTask }: CalendarViewProps) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [dayPopup, setDayPopup] = useState<DayPopupState | null>(null);
  const [viewMode, setViewMode] = useState<'day' | 'week' | 'month' | 'year'>('month');

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const handlePrev = () => {
    const d = new Date(currentDate);
    if (viewMode === 'day') d.setDate(d.getDate() - 1);
    else if (viewMode === 'week') d.setDate(d.getDate() - 7);
    else if (viewMode === 'month') d.setMonth(d.getMonth() - 1);
    else if (viewMode === 'year') d.setFullYear(d.getFullYear() - 1);
    setCurrentDate(d);
  };
  const handleNext = () => {
    const d = new Date(currentDate);
    if (viewMode === 'day') d.setDate(d.getDate() + 1);
    else if (viewMode === 'week') d.setDate(d.getDate() + 7);
    else if (viewMode === 'month') d.setMonth(d.getMonth() + 1);
    else if (viewMode === 'year') d.setFullYear(d.getFullYear() + 1);
    setCurrentDate(d);
  };
  const today = new Date();

  // Period ranges for spans
  const periodRange = useMemo(() => {
    if (viewMode === 'day') {
      return { start: currentDate, end: currentDate };
    }
    if (viewMode === 'week') {
      const s = new Date(currentDate);
      s.setDate(s.getDate() - s.getDay());
      const e = new Date(s);
      e.setDate(e.getDate() + 6);
      return { start: s, end: e };
    }
    if (viewMode === 'month') {
      return { start: new Date(year, month, 1), end: new Date(year, month + 1, 0) };
    }
    return { start: new Date(year, 0, 1), end: new Date(year, 11, 31) };
  }, [currentDate, viewMode, year, month]);

  /** Multi-day and single-day span map */
  const spanMap = useMemo(() => buildSpans(tasks, periodRange.start, periodRange.end), [tasks, periodRange]);

  const renderHeaderTitle = () => {
    if (viewMode === 'day') {
      return currentDate.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    }
    if (viewMode === 'week') {
      const s = periodRange.start;
      const e = periodRange.end;
      if (s.getMonth() === e.getMonth()) return `${MONTHS[s.getMonth()]} ${s.getDate()} – ${e.getDate()}, ${s.getFullYear()}`;
      if (s.getFullYear() === e.getFullYear()) return `${MONTHS[s.getMonth()]} ${s.getDate()} – ${MONTHS[e.getMonth()]} ${e.getDate()}, ${s.getFullYear()}`;
      return `${MONTHS[s.getMonth()]} ${s.getDate()}, ${s.getFullYear()} – ${MONTHS[e.getMonth()]} ${e.getDate()}, ${e.getFullYear()}`;
    }
    if (viewMode === 'month') return `${MONTHS[month]} ${year}`;
    if (viewMode === 'year') return `${year}`;
  };

  /** Multi-day and single-day span map */
  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfWeek(year, month);

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const formatPopupTitle = (y: number, m: number, d: number) =>
    new Date(y, m, d).toLocaleDateString(undefined, {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });

  const handleToggleComplete = async (task: Task) => {
    const live = tasks.find((t) => t.id === task.id) ?? task;
    const newStatus = live.status === 'Completed' ? 'In process' : 'Completed';
    try { await onUpdateTask(task.id, { status: newStatus }); } catch { /* logged by parent */ }
  };

  const handleTaskClick = (taskId: string) => {
    setDayPopup(null);
    onNavigateToTask?.(taskId);
  };

  const openDayPopup = (day: number, dayTasks: Task[]) => {
    if (dayTasks.length > 0) setDayPopup({ year, month, day, tasks: dayTasks });
  };

  return (
    <div className="flex-1 overflow-auto p-3 sm:p-5 pb-28">
      {/* ── header ── */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <button type="button" onClick={handlePrev} className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors" style={{ color: 'var(--text-secondary)' }}>
            <ChevronLeft size={16} />
          </button>
          <h2 className="text-base sm:text-lg font-bold min-w-[120px] text-center" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
            {renderHeaderTitle()}
          </h2>
          <button type="button" onClick={handleNext} className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors" style={{ color: 'var(--text-secondary)' }}>
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={viewMode}
            onChange={(e) => setViewMode(e.target.value as any)}
            className="text-[12px] px-3.5 py-[6px] rounded-lg font-medium transition-colors border border-[var(--border-color)] outline-none"
            style={{ background: 'var(--card-bg-solid)', color: 'var(--text-primary)' }}
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="year">Year</option>
          </select>
          <button
            type="button"
            onClick={() => setCurrentDate(new Date())}
            className="text-[12px] px-3.5 py-[6px] rounded-lg font-medium transition-colors"
            style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}
          >
            Today
          </button>
        </div>
      </div>

      {/* ── render views ── */}
      {viewMode === 'month' && (
      <div className="grid grid-cols-7 border border-[var(--border-color)] rounded-xl overflow-hidden">
        {/* day-of-week headers */}
        {DAYS.map((day, i) => (
          <div
            key={day}
            className="px-2 py-2.5 text-center text-[11px] font-semibold border-b border-[var(--border-color)]"
            style={{ background: 'var(--sidebar-hover)', color: 'var(--text-tertiary)' }}
          >
            <span className="hidden sm:inline">{day}</span>
            <span className="sm:hidden">{DAYS_SHORT[i]}</span>
          </div>
        ))}

        {/* day cells */}
        {cells.map((day, i) => {
          const k = day ? `${year}-${month}-${day}` : `empty-${i}`;
          const daySpans = day ? (spanMap.get(k) ?? []) : [];
          const dayTasks = day ? daySpans.map(s => s.spanRow.task) : [];
          const isToday =
            day &&
            today.getFullYear() === year &&
            today.getMonth() === month &&
            today.getDate() === day;

          // sort spans by lane so they stack correctly
          const sorted = [...daySpans].sort((a, b) => a.spanRow.lane - b.spanRow.lane);
          const MAX_LANES = 3;
          const shown = sorted.slice(0, MAX_LANES);
          const hidden = sorted.length > MAX_LANES ? sorted.length - MAX_LANES : 0;

          return (
            <div
              key={k}
              className={`min-h-[72px] sm:min-h-[110px] border-b border-r border-[var(--border-color)] p-0.5 sm:p-1 cursor-pointer select-none transition-colors ${
                !day ? '' : 'hover:bg-[var(--row-hover)]'
              } ${isToday ? 'ring-2 ring-inset ring-[var(--primary)]' : ''}`}
              style={{ background: !day ? 'var(--sidebar-hover)' : 'var(--card-bg-solid)' }}
              onClick={() => day && openDayPopup(day, dayTasks)}
            >
              {day && (
                <>
                  {/* date number */}
                  <div className="text-[10px] sm:text-xs font-medium px-0.5 mb-0.5 sm:mb-1" style={{ color: isToday ? 'var(--primary)' : 'var(--text-secondary)', fontWeight: isToday ? 700 : 500 }}>
                    {day}
                  </div>

                  {/* task spans */}
                  <div className="space-y-[2px]">
                    {shown.map(({ spanRow, kind }) => {
                      const { task, color } = spanRow;
                      const isCompleted = task.status === 'Completed';
                      const pill =
                        kind === 'single'
                          ? 'rounded mx-0.5'
                          : kind === 'start'
                          ? 'rounded-l ml-0.5 mr-0 pr-0'
                          : kind === 'end'
                          ? 'rounded-r ml-0 mr-0.5 pl-0'
                          : 'ml-0 mr-0 rounded-none px-0'; // middle

                      return (
                        <div
                          key={task.id + kind}
                          className={`text-[9px] sm:text-[10px] px-1 sm:px-1.5 py-[2px] truncate leading-tight ${pill} ${isCompleted ? 'opacity-60 line-through' : ''}`}
                          style={{ backgroundColor: color.bg, color: color.text }}
                          title={task.title}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTaskClick(task.id);
                          }}
                        >
                          {/* only show title on start/single segment */}
                          {(kind === 'single' || kind === 'start') ? task.title : '\u00A0'}
                        </div>
                      );
                    })}
                    {hidden > 0 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); openDayPopup(day, dayTasks); }}
                        className="text-[9px] sm:text-[10px] text-gray-500 hover:text-blue-600 px-1 py-[1px] rounded w-full text-left hover:bg-blue-50/80 transition-colors"
                      >
                        +{hidden} more
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      )}

      {viewMode === 'week' && (
        <div className="grid grid-cols-7 border border-[var(--border-color)] rounded-xl overflow-hidden h-[calc(100vh-220px)] min-h-[400px]">
          {DAYS.map((day, i) => (
            <div
              key={day}
              className="px-2 py-2.5 text-center text-[11px] font-semibold border-b border-[var(--border-color)]"
              style={{ background: 'var(--sidebar-hover)', color: 'var(--text-tertiary)' }}
            >
              <span className="hidden sm:inline">{day}</span>
              <span className="sm:hidden">{DAYS_SHORT[i]}</span>
            </div>
          ))}
          {Array.from({ length: 7 }).map((_, i) => {
            const d = new Date(periodRange.start);
            d.setDate(d.getDate() + i);
            const cy = d.getFullYear();
            const cm = d.getMonth();
            const cd = d.getDate();
            const k = `${cy}-${cm}-${cd}`;
            const daySpans = spanMap.get(k) ?? [];
            const dayTasks = [...new Map(daySpans.map(s => [s.spanRow.task.id, s.spanRow.task])).values()];
            const isToday = today.getFullYear() === cy && today.getMonth() === cm && today.getDate() === cd;

            const sorted = [...daySpans].sort((a, b) => a.spanRow.lane - b.spanRow.lane);
            const MAX_LANES = 12;
            const shown = sorted.slice(0, MAX_LANES);
            const hidden = sorted.length > MAX_LANES ? sorted.length - MAX_LANES : 0;

            return (
              <div
                key={k}
                className={`border-r border-[var(--border-color)] p-0.5 sm:p-1 cursor-pointer select-none transition-colors hover:bg-[var(--row-hover)] ${isToday ? 'ring-2 ring-inset ring-[var(--primary)]' : ''}`}
                style={{ background: 'var(--card-bg-solid)' }}
                onClick={() => openDayPopup(cd, dayTasks)}
              >
                <div className="text-[10px] sm:text-xs font-medium px-0.5 mb-0.5 sm:mb-1" style={{ color: isToday ? 'var(--primary)' : 'var(--text-secondary)', fontWeight: isToday ? 700 : 500 }}>
                  {cd} {MONTHS[cm].substring(0, 3)}
                </div>
                <div className="space-y-[2px]">
                   {shown.map(({ spanRow, kind }) => {
                       const { task, color } = spanRow;
                       const isCompleted = task.status === 'Completed';
                       const pill = kind === 'single' ? 'rounded mx-0.5' : kind === 'start' ? 'rounded-l ml-0.5 mr-0 pr-0' : kind === 'end' ? 'rounded-r ml-0 mr-0.5 pl-0' : 'ml-0 mr-0 rounded-none px-0';
                       return (
                         <div
                           key={task.id + kind}
                           className={`text-[9px] sm:text-[10px] px-1 sm:px-1.5 py-[2px] truncate leading-tight ${pill} ${isCompleted ? 'opacity-60 line-through' : ''}`}
                           style={{ backgroundColor: color.bg, color: color.text }}
                           title={task.title}
                           onClick={(e) => { e.stopPropagation(); handleTaskClick(task.id); }}
                         >
                           {(kind === 'single' || kind === 'start') ? task.title : '\u00A0'}
                         </div>
                       );
                   })}
                   {hidden > 0 && (
                     <button type="button" onClick={(e) => { e.stopPropagation(); openDayPopup(cd, dayTasks); }} className="text-[9px] sm:text-[10px] text-gray-500 hover:text-blue-600 px-1 py-[1px] rounded w-full text-left hover:bg-blue-50/80 transition-colors">
                       +{hidden} more
                     </button>
                   )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'day' && (() => {
        const d = new Date(currentDate);
        const cy = d.getFullYear();
        const cm = d.getMonth();
        const cd = d.getDate();
        const k = `${cy}-${cm}-${cd}`;
        const daySpans = spanMap.get(k) ?? [];
        const dayTasks = [...new Map(daySpans.map(s => [s.spanRow.task.id, s.spanRow.task])).values()];

        return (
          <div className="border border-[var(--border-color)] rounded-xl p-4 sm:p-6 bg-[var(--card-bg-solid)] min-h-[400px]">
            {dayTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center pt-20 pb-20 text-[var(--text-tertiary)] text-[14px]">
                <p>No tasks scheduled for this day.</p>
              </div>
            ) : (
              <ul className="space-y-3">
                {dayTasks.map((task) => {
                  const live = tasks.find((t) => t.id === task.id) ?? task;
                  const isCompleted = live.status === 'Completed';
                  const col = taskColor(task.id);

                  let timeInfo = '';
                  const startDisplay = live.start_datetime || live.start_date || '';
                  if (startDisplay) timeInfo += startDisplay;
                  if (live.end_datetime) timeInfo += ' – ' + live.end_datetime;
                  const startDateOnly = (live.start_datetime || live.start_date || '').split(' ')[0];
                  if ((live.estimate_deadline || live.end_date) && (live.estimate_deadline || live.end_date) !== startDateOnly) {
                    timeInfo += (timeInfo ? ' · deadline ' : 'Deadline: ') + (live.estimate_deadline || live.end_date);
                  }

                  return (
                    <li key={task.id}>
                      <div className="flex gap-3 sm:gap-4 px-4 py-3 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors" style={{ border: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }}>
                        <div className="w-1.5 shrink-0 rounded-full self-stretch" style={{ backgroundColor: col.bg }} aria-hidden />
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); void handleToggleComplete(task); }}
                          className="mt-1 h-5 w-5 shrink-0 rounded-md border-2 flex items-center justify-center transition-colors"
                          style={isCompleted ? { background: 'var(--success)', borderColor: 'var(--success)', color: '#fff' } : { borderColor: 'var(--text-tertiary)' }}
                        >
                          {isCompleted && <Check size={12} strokeWidth={3} />}
                        </button>
                        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => handleTaskClick(task.id)}>
                          <div className="text-[14px] sm:text-[15px] font-semibold leading-snug transition-all" style={{ color: isCompleted ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: isCompleted ? 'line-through' : 'none' }}>
                            {live.title}
                          </div>
                          {timeInfo && (
                            <div className="flex items-center gap-1 mt-1.5 text-[11px] sm:text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                              <Clock size={12} className="shrink-0" />
                              <span>{timeInfo}</span>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            <span className={`inline-flex items-center px-2 py-1 rounded-md text-[11px] font-medium border ${STATUS_TEXT_COLORS[live.status] || 'text-gray-600 bg-gray-50 border-gray-200'}`}>
                              {live.status}
                            </span>
                            {live.priority && (
                              <span className={`inline-flex items-center px-2 py-1 rounded-md text-[11px] font-medium border ${PRIORITY_COLORS[live.priority] || 'text-gray-500 bg-gray-50 border-gray-200'}`}>
                                {live.priority}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })()}

      {viewMode === 'year' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
          {Array.from({ length: 12 }).map((_, mIdx) => {
            const mDays = getDaysInMonth(year, mIdx);
            const mFirstDay = getFirstDayOfWeek(year, mIdx);
            const mCells: (number | null)[] = [];
            for (let i = 0; i < mFirstDay; i++) mCells.push(null);
            for (let d = 1; d <= mDays; d++) mCells.push(d);

            return (
              <div key={mIdx} className="border border-[var(--border-color)] rounded-xl overflow-hidden bg-[var(--card-bg-solid)] p-3">
                <div className="text-[14px] font-bold mb-2 ml-1" style={{ color: 'var(--primary)' }}>{MONTHS[mIdx]}</div>
                <div className="grid grid-cols-7 gap-y-1">
                  {DAYS_SHORT.map((day, i) => (
                    <div key={'h'+i} className="text-center text-[10px] font-medium mb-1" style={{ color: 'var(--text-tertiary)' }}>{day}</div>
                  ))}
                  {mCells.map((day, i) => {
                    if (!day) return <div key={`empty-${i}`} />;
                    const k = `${year}-${mIdx}-${day}`;
                    const daySpans = spanMap.get(k) ?? [];
                    const hasTasks = daySpans.length > 0;
                    const isToday = today.getFullYear() === year && today.getMonth() === mIdx && today.getDate() === day;
                    return (
                       <div key={day} className="flex justify-center items-center h-7 relative cursor-pointer" onClick={() => {
                          setCurrentDate(new Date(year, mIdx, day));
                          setViewMode('day');
                       }}>
                         <div className={`w-6 h-6 flex items-center justify-center rounded-full text-[11px] ${hasTasks ? 'font-bold' : ''} hover:bg-[var(--sidebar-hover)] transition-colors`}
                              style={{ 
                                color: isToday ? '#fff' : (hasTasks ? 'var(--text-primary)' : 'var(--text-secondary)'),
                                background: isToday ? 'var(--primary)' : 'transparent'
                              }}>
                           {day}
                         </div>
                         {hasTasks && !isToday && <div className="absolute bottom-[2px] w-1 h-1 rounded-full bg-[var(--primary)]" />}
                       </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── day popup ── */}
      {dayPopup && (
        <div
          className="fixed inset-0 z-[205] overflow-y-auto overscroll-contain"
          style={{ background: 'var(--modal-overlay)' }}
          onClick={() => setDayPopup(null)}
        >
          <div className="flex min-h-full items-center justify-center px-3 py-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-day-title"
              className="w-full max-w-[min(440px,calc(100vw-1.5rem))] rounded-2xl shadow-2xl flex flex-col modal-dialog-animate glass-surface-strong max-h-[min(88dvh,560px)] min-h-0 border border-[var(--border-color)]"
              onClick={(e) => e.stopPropagation()}
            >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-color)] px-4 sm:px-5 py-4 shrink-0">
              <div>
                <h3 id="calendar-day-title" className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>
                  Tasks for this day
                </h3>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {formatPopupTitle(dayPopup.year, dayPopup.month, dayPopup.day)}
                </p>
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-tertiary)' }}>{dayPopup.tasks.length} task(s)</p>
              </div>
              <button
                type="button"
                onClick={() => setDayPopup(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] shrink-0 transition-colors"
                style={{ color: 'var(--text-tertiary)' }}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <ul className="overflow-y-auto flex-1 min-h-0 p-2.5 space-y-2">
              {dayPopup.tasks.map((task) => {
                const live = tasks.find((t) => t.id === task.id) ?? task;
                const isCompleted = live.status === 'Completed';
                const col = taskColor(task.id);

                  const deadlineD = live.estimate_deadline || live.end_date || '';
                  const startDisplay2 = live.start_datetime || live.start_date || '';
                  const startDateOnly2 = startDisplay2.split(' ')[0];

                  let timeInfo = '';
                  if (startDisplay2) timeInfo += startDisplay2;
                  if (live.end_datetime) timeInfo += ' – ' + live.end_datetime;
                  if (deadlineD && deadlineD !== startDateOnly2) {
                  timeInfo += (timeInfo ? ' · deadline ' : 'Deadline: ') + deadlineD;
                }

                const spanDays =
                  effectiveStart(live) && effectiveEnd(live)
                    ? daysBetween(effectiveStart(live)!, effectiveEnd(live)!) + 1
                    : null;

                return (
                  <li key={task.id}>
                    <div
                      className="flex gap-2.5 rounded-xl px-3 sm:px-3.5 py-2.5 hover:bg-[var(--sidebar-hover)] transition-colors"
                      style={{ border: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }}
                    >
                      <div
                        className="w-1 shrink-0 rounded-full self-stretch"
                        style={{ backgroundColor: col.bg }}
                        aria-hidden
                      />

                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); void handleToggleComplete(task); }}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded-md border-2 flex items-center justify-center transition-colors"
                        style={isCompleted ? { background: 'var(--success)', borderColor: 'var(--success)', color: '#fff' } : { borderColor: 'var(--text-tertiary)' }}
                        aria-label={isCompleted ? 'Mark incomplete' : 'Mark complete'}
                      >
                        {isCompleted && <Check size={10} strokeWidth={3} />}
                      </button>

                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={() => handleTaskClick(task.id)}
                      >
                        <div
                          className="text-[13px] font-medium leading-snug transition-all"
                          style={{
                            color: isCompleted ? 'var(--text-tertiary)' : 'var(--text-primary)',
                            textDecoration: isCompleted ? 'line-through' : 'none',
                          }}
                        >
                          {live.title}
                        </div>

                        {timeInfo && (
                          <div className="flex items-center gap-1 mt-1 text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                            <Clock size={10} className="shrink-0" aria-hidden />
                            <span>{timeInfo}</span>
                            {spanDays && spanDays > 1 && (
                              <span className="ml-1 px-1.5 py-px rounded-md text-[9px] font-semibold" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
                                {spanDays}d
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1 mt-1.5">
                          <span className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${STATUS_TEXT_COLORS[live.status] || 'text-gray-600 bg-gray-50 border-gray-200'}`}>
                            {live.status}
                          </span>
                          {live.priority && (
                            <span className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${PRIORITY_COLORS[live.priority] || 'text-gray-500 bg-gray-50 border-gray-200'}`}>
                              {live.priority}
                            </span>
                          )}
                          {live.work_for && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium truncate max-w-[120px]" style={{ color: 'var(--primary)', background: 'var(--primary-light)', border: '1px solid rgba(0,122,255,0.15)' }}>
                              {live.work_for}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
