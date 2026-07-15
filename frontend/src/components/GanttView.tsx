'use client';

import { useMemo, useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Task, ColumnConfig } from '@/types';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { parseTaskDate } from '@/lib/task-buckets';

interface GanttViewProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  columns?: ColumnConfig[];
  onUpdateCustomField?: (taskId: string, customKey: string, value: string) => void;
}

const DAY_WIDTH = 28; // px per day
const ROW_HEIGHT = 36; // px per row
const LABEL_WIDTH = 240; // px for task name column (wider for tree indent)
const VISIBLE_DAYS = 60; // days to show in the viewport

/** Prefer DD/MM/YYYY (app task fields), then ISO/other strings `Date` can parse. */
function parseTaskDateFlexible(s: string | null | undefined): Date | null {
  if (!s) return null;
  const dmy = parseTaskDate(s);
  if (dmy) return dmy;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function diffDays(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const PRIORITY_COLORS: Record<string, string> = {
  Urgent: '#ff3b30',
  High: '#ff9500',
  Normal: '#007aff',
  Low: '#34c759',
};

/** Extract the date-only part from start_datetime ("DD/MM/YYYY HH:mm") or return the raw string. */
function taskStartStr(t: Task): string | null | undefined {
  if (t.start_datetime) return t.start_datetime.split(' ')[0];
  return t.start_date || null;
}

export default function GanttView({ tasks, onUpdateTask, columns, onUpdateCustomField }: GanttViewProps) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [viewStart, setViewStart] = useState(() => addDays(today, -7));
  const [activePopover, setActivePopover] = useState<{
    taskId: string;
    rect: DOMRect;
  } | null>(null);

  const viewEnd = addDays(viewStart, VISIBLE_DAYS - 1);

  // Find the first column config that represents task progress
  const progressColumn = useMemo(() => {
    return columns?.find((c) => c.dataType === 'progress');
  }, [columns]);

  // Resolve progress percentage (with fallback to task status)
  const getTaskProgress = (t: Task): number => {
    if (progressColumn) {
      const customKey = progressColumn.key.replace(/^custom:/, '');
      const customVal = t.custom_fields?.[customKey];
      if (customVal !== undefined && customVal !== '') {
        const parsed = parseInt(customVal, 10);
        if (!isNaN(parsed)) return Math.min(100, Math.max(0, parsed));
      }
    }
    // Status fallback mapping
    const s = (t.status || '').toLowerCase();
    if (s === 'completed') return 100;
    if (s === 'in process' || s === 'in progress' || s === 'doing' || s === 'active') return 50;
    return 0;
  };

  const handleUpdateProgress = (taskId: string, pct: number) => {
    setActivePopover(null);
    if (progressColumn && onUpdateCustomField) {
      onUpdateCustomField(taskId, progressColumn.key, String(pct));
    } else {
      // Fallback: update task status
      let newStatus = 'Todo';
      if (pct === 100) newStatus = 'Completed';
      else if (pct > 0) newStatus = 'In process';
      onUpdateTask(taskId, { status: newStatus });
    }
  };

  // Tasks that have at least one field set *and* we can parse a real calendar date
  const ganttTasks = useMemo(() => {
    const dated = tasks.filter(
      (t) => parseTaskDateFlexible(taskStartStr(t)) ?? parseTaskDateFlexible(t.estimate_deadline)
    );
    const datedIds = new Set(dated.map(t => t.id));
    // Build hierarchy from dated tasks
    const cMap = new Map<string, Task[]>();
    const topLevel: Task[] = [];
    for (const t of dated) {
      if (t.parent_task_id && datedIds.has(t.parent_task_id)) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: { task: Task; start: Date; end: Date; depth: number; isLast: boolean; chain: string[] }[] = [];
    const lastSet = new Set<string>();
    const walk = (list: Task[], depth: number, chain: string[]) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const s = parseTaskDateFlexible(taskStartStr(t)) ?? parseTaskDateFlexible(t.estimate_deadline);
        if (!s) continue;
        const e = parseTaskDateFlexible(t.estimate_deadline) ?? s;
        if (i === list.length - 1) lastSet.add(t.id);
        ordered.push({ task: t, start: startOfDay(s), end: startOfDay(e), depth, isLast: i === list.length - 1, chain });
        const kids = cMap.get(t.id);
        if (kids) walk(kids, depth + 1, [...chain, t.id]);
      }
    };
    walk(topLevel, 0, []);
    return { items: ordered, lastChildSet: lastSet };
  }, [tasks]);

  // Find the earliest task start date in dated tasks
  const earliestTaskDate = useMemo(() => {
    if (ganttTasks.items.length === 0) return null;
    let earliest = ganttTasks.items[0].start;
    for (const item of ganttTasks.items) {
      if (item.start < earliest) {
        earliest = item.start;
      }
    }
    return earliest;
  }, [ganttTasks.items]);

  // Auto-focus viewStart to earliest task if it is out of default viewport
  useEffect(() => {
    if (earliestTaskDate) {
      const defaultStart = addDays(today, -7);
      const defaultEnd = addDays(today, VISIBLE_DAYS - 1);
      if (earliestTaskDate < defaultStart || earliestTaskDate > defaultEnd) {
        setViewStart(addDays(earliestTaskDate, -3)); // Start 3 days before earliest task for breathing room
      }
    }
  }, [earliestTaskDate, today]);

  // Build day headers grouped by month
  const days = useMemo(() => {
    return Array.from({ length: VISIBLE_DAYS }, (_, i) => addDays(viewStart, i));
  }, [viewStart]);

  const monthGroups = useMemo(() => {
    const groups: { label: string; startIdx: number; count: number }[] = [];
    let cur = { label: '', startIdx: 0, count: 0 };
    days.forEach((d, i) => {
      const lbl = `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
      if (lbl !== cur.label) {
        if (cur.count > 0) groups.push(cur);
        cur = { label: lbl, startIdx: i, count: 1 };
      } else {
        cur.count++;
      }
    });
    if (cur.count > 0) groups.push(cur);
    return groups;
  }, [days]);

  const todayOffset = diffDays(viewStart, today);

  const shiftDays = (n: number) => setViewStart(d => addDays(d, n));

  return (
    <div className="flex-1 overflow-hidden flex flex-col" style={{ background: 'var(--background)' }}>
      {/* Toolbar */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-color)] shrink-0" style={{ background: 'var(--card-bg-solid)' }}>
        <button type="button" onClick={() => shiftDays(-14)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          onClick={() => setViewStart(addDays(today, -7))}
          className="px-3 py-1 text-[12px] font-medium rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-secondary)' }}
        >
          Today
        </button>
        <button type="button" onClick={() => shiftDays(14)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
          <ChevronRight size={16} />
        </button>
        <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
          {MONTH_NAMES[viewStart.getMonth()]} {viewStart.getFullYear()} – {MONTH_NAMES[viewEnd.getMonth()]} {viewEnd.getFullYear()}
        </span>
        <span className="ml-auto text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
          {ganttTasks.items.length} task{ganttTasks.items.length !== 1 ? 's' : ''} with dates
        </span>
      </div>

      {ganttTasks.items.length === 0 && (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="text-[15px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>No tasks with dates</div>
            <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Set a start date or deadline on tasks to see them here.</div>
          </div>
        </div>
      )}

      {ganttTasks.items.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div style={{ display: 'flex', minWidth: LABEL_WIDTH + VISIBLE_DAYS * DAY_WIDTH }}>
            {/* Left label column */}
            <div style={{ width: LABEL_WIDTH, minWidth: LABEL_WIDTH, flexShrink: 0 }}>
              {/* Month header spacer */}
              <div style={{ height: 24, borderBottom: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }} />
              {/* Day header spacer */}
              <div style={{ height: 26, borderBottom: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }} />
              {/* Rows */}
              {ganttTasks.items.map(({ task, depth, isLast, chain }) => {
                const guides: ('line' | 'last' | 'branch' | 'none')[] = [];
                for (let i = 0; i < depth; i++) {
                  if (i === depth - 1) {
                    guides.push(isLast ? 'last' : 'branch');
                  } else {
                    guides.push(ganttTasks.lastChildSet.has(chain[i + 1]) ? 'none' : 'line');
                  }
                }
                return (
                  <div
                    key={task.id}
                    style={{
                      height: ROW_HEIGHT,
                      display: 'flex',
                      alignItems: 'stretch',
                      borderBottom: '1px solid var(--border-color)',
                      background: 'var(--card-bg-solid)',
                      position: 'sticky',
                      left: 0,
                      zIndex: 2,
                    }}
                  >
                    {guides.map((g, i) => (
                      <div key={i} className="tree-guide">
                        {g === 'line' && <div className="tree-vline" />}
                        {g === 'branch' && <><div className="tree-tee-top" /><div className="tree-tee-bend" /><div className="tree-tee-bottom" /></>}
                        {g === 'last' && <><div className="tree-elbow-top" /><div className="tree-elbow-bend" /></>}
                      </div>
                    ))}
                    <div className="flex items-center flex-1 min-w-0 px-1.5 gap-1.5 justify-between">
                      <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                        <span
                          className="truncate text-[12px] font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                          title={task.title}
                        >
                          {task.title}
                        </span>
                        <span style={{ fontSize: 9, color: 'var(--text-tertiary)' }}>
                          {(() => {
                            const s = parseTaskDateFlexible(taskStartStr(task)) ?? parseTaskDateFlexible(task.estimate_deadline);
                            const e = parseTaskDateFlexible(task.estimate_deadline) ?? s;
                            if (!s || !e) return '—';
                            const fmt = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear().toString().slice(-2)}`;
                            return `${fmt(s)} - ${fmt(e)}`;
                          })()}
                        </span>
                      </div>
                      {(() => {
                        const progressPercent = getTaskProgress(task);
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setActivePopover({ taskId: task.id, rect });
                            }}
                            className="px-1 py-0.5 rounded text-[10px] font-semibold border transition-all shrink-0 hover:border-[var(--primary)]"
                            style={{
                              background: progressPercent === 100 ? 'rgba(52, 199, 89, 0.1)' : progressPercent > 0 ? 'rgba(0, 122, 255, 0.1)' : 'var(--background)',
                              color: progressPercent === 100 ? '#34c759' : progressPercent > 0 ? 'var(--primary)' : 'var(--text-tertiary)',
                              borderColor: progressPercent === 100 ? '#34c75944' : progressPercent > 0 ? 'var(--primary-light)' : 'var(--border-color)',
                            }}
                          >
                            {progressPercent}%
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Grid area */}
            <div style={{ flex: 1, position: 'relative' }}>
              {/* Month header */}
              <div style={{ display: 'flex', height: 24, background: 'var(--card-bg-solid)', borderBottom: '1px solid var(--border-color)', position: 'sticky', top: 0, zIndex: 3 }}>
                {monthGroups.map(g => (
                  <div
                    key={g.label}
                    style={{
                      width: g.count * DAY_WIDTH,
                      minWidth: g.count * DAY_WIDTH,
                      display: 'flex',
                      alignItems: 'center',
                      paddingLeft: 6,
                      borderRight: '1px solid var(--border-color)',
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {g.label}
                  </div>
                ))}
              </div>

              {/* Day header */}
              <div style={{ display: 'flex', height: 26, background: 'var(--card-bg-solid)', borderBottom: '1px solid var(--border-color)', position: 'sticky', top: 24, zIndex: 3 }}>
                {days.map((d, i) => {
                  const isToday = i === todayOffset;
                  const isSun = d.getDay() === 0;
                  const isSat = d.getDay() === 6;
                  return (
                    <div
                      key={i}
                      style={{
                        width: DAY_WIDTH,
                        minWidth: DAY_WIDTH,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRight: '1px solid var(--border-color)',
                        fontSize: 10,
                        fontWeight: isToday ? 700 : 400,
                        color: isToday ? 'var(--primary)' : (isSun || isSat) ? 'var(--text-tertiary)' : 'var(--text-secondary)',
                        background: isToday ? 'var(--primary-light)' : (isSun || isSat) ? 'var(--sidebar-hover)' : 'transparent',
                      }}
                    >
                      {d.getDate()}
                    </div>
                  );
                })}
              </div>

              {/* Task bars */}
              {ganttTasks.items.map(({ task, start, end, depth }, rowIdx) => {
                const barStart = diffDays(viewStart, start);
                const barEnd = diffDays(viewStart, end);
                const clampedStart = Math.max(0, barStart);
                const clampedEnd = Math.min(VISIBLE_DAYS - 1, barEnd);
                const barWidth = Math.max(1, clampedEnd - clampedStart + 1) * DAY_WIDTH;
                const barLeft = clampedStart * DAY_WIDTH;
                const color = PRIORITY_COLORS[task.priority] ?? PRIORITY_COLORS.Normal;
                const isOverdue = task.status !== 'Completed' && end < today;

                return (
                  <div
                    key={task.id}
                    style={{
                      height: ROW_HEIGHT,
                      position: 'relative',
                      borderBottom: '1px solid var(--border-color)',
                      background: rowIdx % 2 === 0 ? 'var(--card-bg-solid)' : 'var(--sidebar-hover)',
                    }}
                  >
                    {/* Column bg stripes and vertical grid lines for all days */}
                    {days.map((d, i) => {
                      const isToday = i === todayOffset;
                      const isSun = d.getDay() === 0;
                      const isSat = d.getDay() === 6;
                      return (
                        <div
                          key={i}
                          style={{
                            position: 'absolute',
                            left: i * DAY_WIDTH,
                            top: 0,
                            width: DAY_WIDTH,
                            height: ROW_HEIGHT,
                            borderRight: '1px solid var(--border-color)',
                            background: isToday
                              ? 'var(--primary-light)'
                              : (isSun || isSat)
                              ? 'rgba(0,0,0,0.03)'
                              : 'transparent',
                            opacity: isToday ? 0.4 : 1,
                            pointerEvents: 'none',
                          }}
                        />
                      );
                    })}

                    {/* Bar */}
                    {clampedStart <= VISIBLE_DAYS - 1 && clampedEnd >= 0 && (() => {
                      const progressPercent = getTaskProgress(task);
                      return (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            setActivePopover({ taskId: task.id, rect });
                          }}
                          style={{
                            position: 'absolute',
                            left: barLeft,
                            top: 7,
                            width: barWidth,
                            height: ROW_HEIGHT - 14,
                            borderRadius: 6,
                            background: isOverdue ? '#ff3b3015' : `${color}15`,
                            border: `1.5px solid ${isOverdue ? '#ff3b30' : color}`,
                            overflow: 'hidden',
                            cursor: 'pointer',
                            zIndex: 1,
                          }}
                          title={`${task.title} · ${start.toLocaleDateString()} → ${end.toLocaleDateString()} · ${progressPercent}% complete`}
                        >
                          {/* Progress Fill */}
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              top: 0,
                              bottom: 0,
                              width: `${progressPercent}%`,
                              background: isOverdue ? '#ff3b3044' : `${color}44`,
                              transition: 'width 0.3s ease',
                              zIndex: 1,
                            }}
                          />
                          
                          {/* Text overlay */}
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              top: 0,
                              width: '100%',
                              height: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              paddingLeft: 8,
                              paddingRight: 8,
                              zIndex: 2,
                              pointerEvents: 'none',
                            }}
                          >
                            {barWidth > 40 && (
                              <span style={{ fontSize: 10, fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: isOverdue ? '#ff3b30' : color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {task.title} {progressPercent > 0 && `(${progressPercent}%)`}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* Interactive Progress Popover */}
      {activePopover && createPortal(
        <div
          className="fixed z-50 rounded-xl shadow-xl border border-[var(--border-color)] py-1 min-w-[130px] flex flex-col mav-soft-popover"
          style={{
            left: Math.min(activePopover.rect.left, typeof window !== 'undefined' ? window.innerWidth - 150 : 200),
            top: Math.min(activePopover.rect.bottom + 6, typeof window !== 'undefined' ? window.innerHeight - 240 : 200),
          }}
        >
          {/* Backdrop for easy closing */}
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: -1,
            }}
            onClick={() => setActivePopover(null)}
          />
          <div className="px-2 py-1 border-b border-[var(--border-color)] text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
            Set Progress
          </div>
          {[0, 25, 50, 75, 100].map((pct) => {
            const currentPct = getTaskProgress(tasks.find(t => t.id === activePopover.taskId)!);
            return (
              <button
                key={pct}
                type="button"
                onClick={() => handleUpdateProgress(activePopover.taskId, pct)}
                className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center justify-between text-[var(--text-primary)] transition-colors"
              >
                <span>{pct}%</span>
                {pct === currentPct && (
                  <Check size={13} strokeWidth={3} style={{ color: 'var(--primary)' }} aria-hidden />
                )}
              </button>
            );
          })}
          <div className="px-2 py-1.5 border-t border-[var(--border-color)] flex gap-1">
            <input
              type="number"
              min={0}
              max={100}
              placeholder="Custom %"
              className="w-full h-7 rounded border bg-[var(--background)] px-1.5 text-xs outline-none focus:ring-1 focus:ring-[var(--primary)] text-[var(--text-primary)]"
              style={{ borderColor: 'var(--border-color)' }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const val = parseInt((e.target as HTMLInputElement).value, 10);
                  if (!isNaN(val)) {
                    handleUpdateProgress(activePopover.taskId, Math.min(100, Math.max(0, val)));
                  }
                }
              }}
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
