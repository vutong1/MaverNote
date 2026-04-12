'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Sun,
  Moon,
  Heart,
  GripVertical,
  X,
  Calendar,
} from 'lucide-react';
import { Task } from '@/types';
import { api } from '@/lib/api';
import { useEntityChangeListener } from '@/lib/use-entity-change';

/* ───────────── helpers ───────────── */

function fmtDMY(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function isToday(d: Date): boolean {
  const now = new Date();
  return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
}

function dayLabel(d: Date): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (isToday(d)) return 'Today';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.getDate() === yesterday.getDate() && d.getMonth() === yesterday.getMonth() && d.getFullYear() === yesterday.getFullYear()) return 'Yesterday';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (d.getDate() === tomorrow.getDate() && d.getMonth() === tomorrow.getMonth() && d.getFullYear() === tomorrow.getFullYear()) return 'Tomorrow';
  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}`;
}

type Segment = 'work' | 'sleep' | 'personal';

interface SegmentConfig {
  id: Segment;
  label: string;
  icon: React.ReactNode;
  startHour: number;
  endHour: number;
  color: string;
  bgLight: string;
  startAngle: number;
  sweepAngle: number;
}

const SEGMENTS: SegmentConfig[] = [
  {
    id: 'work',
    label: 'Work',
    icon: <Sun size={16} />,
    startHour: 8,
    endHour: 16,
    color: '#3b82f6',
    bgLight: 'rgba(59,130,246,0.08)',
    startAngle: -90,
    sweepAngle: 120,
  },
  {
    id: 'personal',
    label: 'Personal & Family',
    icon: <Heart size={16} />,
    startHour: 16,
    endHour: 24,
    color: '#f59e0b',
    bgLight: 'rgba(245,158,11,0.08)',
    startAngle: 30,
    sweepAngle: 120,
  },
  {
    id: 'sleep',
    label: 'Sleep',
    icon: <Moon size={16} />,
    startHour: 0,
    endHour: 8,
    color: '#8b5cf6',
    bgLight: 'rgba(139,92,246,0.08)',
    startAngle: 150,
    sweepAngle: 120,
  },
];

interface ScheduledTask {
  taskId: string;
  segment: Segment;
  startMinute: number; // minutes offset from segment start (0-479)
  durationMinutes: number;
}

function segmentOffsetToTime(segment: Segment, offset: number): { hour: number; minute: number } {
  const cfg = SEGMENTS.find(s => s.id === segment)!;
  const totalMinutes = cfg.startHour * 60 + offset;
  return { hour: Math.floor(totalMinutes / 60) % 24, minute: totalMinutes % 60 };
}

function formatTime(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/* ───────── SVG arc helpers ───────── */

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`;
}

/** Legacy localStorage key (migrated once to API per day). */
const LEGACY_SCHED_PREFIX = 'tv_sched_';

function normalizeScheduleItems(raw: unknown): ScheduledTask[] {
  if (!Array.isArray(raw)) return [];
  const segs = new Set<Segment>(['work', 'sleep', 'personal']);
  const out: ScheduledTask[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const taskId = String(o.taskId ?? '').trim();
    const segment = o.segment as Segment;
    if (!taskId || !segs.has(segment)) continue;
    const sm = Number(o.startMinute);
    const dm = Number(o.durationMinutes);
    out.push({
      taskId,
      segment,
      startMinute: Number.isFinite(sm) ? Math.max(0, Math.min(479, Math.floor(sm))) : 0,
      durationMinutes: Number.isFinite(dm) ? Math.max(1, Math.min(480, Math.floor(dm))) : 60,
    });
  }
  return out;
}

function tryReadLegacyLocal(dateStr: string): ScheduledTask[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${LEGACY_SCHED_PREFIX}${dateStr}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeScheduleItems(parsed);
  } catch {
    return [];
  }
}

/* ────────────────── priority colors ────────────────── */

function priorityColor(p: string): string {
  if (p === 'Important') return 'var(--danger, #ef4444)';
  if (p === 'Low') return 'var(--text-tertiary, #94a3b8)';
  return 'var(--primary, #3b82f6)';
}

function statusColor(s: string): string {
  if (s === 'Completed') return 'var(--success, #22c55e)';
  if (s === 'In process' || s === 'In Progress') return 'var(--warning, #f59e0b)';
  return 'var(--text-tertiary, #94a3b8)';
}

/* ═══════════════════ COMPONENT ═══════════════════ */

interface Props {
  tasks: Task[];
  workspaceId: string;
  userId: string;
}

export default function TimeVisualView({ tasks, workspaceId, userId }: Props) {
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [scheduled, setScheduled] = useState<ScheduledTask[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [dragOverSegment, setDragOverSegment] = useState<Segment | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<{ segment: Segment; item: ScheduledTask; taskData: Task } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const saveGen = useRef(0);
  /** Prevents stale HTTP responses from overwriting state when the user changes day quickly. */
  const loadGen = useRef(0);

  const dateStr = fmtDMY(currentDate);

  // Live clock tick
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const loadSchedule = useCallback(async () => {
    if (!workspaceId || !userId) {
      // Invalidate any in-flight GET so a stale response cannot apply after workspace/user clears.
      loadGen.current += 1;
      setScheduled([]);
      setScheduleLoading(false);
      return;
    }
    const myGen = ++loadGen.current;
    setScheduleLoading(true);
    try {
      const { items } = await api.timeVisualSchedule.get(workspaceId, dateStr);
      if (myGen !== loadGen.current) return;
      let list = normalizeScheduleItems(items);
      if (list.length === 0) {
        const legacy = tryReadLegacyLocal(dateStr);
        if (legacy.length > 0) {
          try {
            await api.timeVisualSchedule.put(workspaceId, dateStr, legacy);
            if (myGen !== loadGen.current) return;
            try {
              localStorage.removeItem(`${LEGACY_SCHED_PREFIX}${dateStr}`);
            } catch {
              /* ignore */
            }
            list = normalizeScheduleItems(legacy);
          } catch (err) {
            console.error('Time Visual legacy migrate failed:', err);
            if (myGen !== loadGen.current) return;
            list = legacy;
          }
        }
      }
      if (myGen !== loadGen.current) return;
      setScheduled(list);
    } catch (err) {
      console.error('Time Visual load failed:', err);
      if (myGen !== loadGen.current) return;
      setScheduled([]);
    } finally {
      if (myGen === loadGen.current) setScheduleLoading(false);
    }
  }, [workspaceId, userId, dateStr]);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    return () => {
      loadGen.current += 1;
    };
  }, []);

  useEntityChangeListener(
    useCallback(
      (msg) => {
        if (msg.entity_type !== 'time_visual_schedule') return;
        if (msg.workspace_id !== workspaceId) return;
        // Only react to this user's schedule (ignore teammates in the same workspace).
        if (msg.data?.user_id != null && msg.data.user_id !== userId) return;
        if (msg.data?.date != null && msg.data.date !== dateStr) return;
        loadSchedule();
      },
      [workspaceId, userId, dateStr, loadSchedule],
    ),
  );

  const persist = useCallback(
    (items: ScheduledTask[]) => {
      setScheduled(items);
      if (!workspaceId || !userId) return;
      const gen = ++saveGen.current;
      api.timeVisualSchedule
        .put(workspaceId, dateStr, items)
        .catch((err) => {
          console.error('Time Visual save failed:', err);
          if (gen === saveGen.current) loadSchedule();
        });
    },
    [workspaceId, userId, dateStr, loadSchedule],
  );

  const goDay = useCallback((delta: number) => {
    setCurrentDate(prev => {
      const d = new Date(prev);
      d.setDate(d.getDate() + delta);
      return d;
    });
  }, []);

  const goToday = useCallback(() => setCurrentDate(new Date()), []);

  // Tasks not yet scheduled for this day
  const unscheduledTasks = useMemo(() => {
    const scheduledIds = new Set(scheduled.map(s => s.taskId));
    return tasks.filter(t => {
      if (scheduledIds.has(t.id)) return false;
      if (t.status === 'Completed') return false;
      return true;
    });
  }, [tasks, scheduled]);

  const scheduledWithData = useMemo(() => {
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    return scheduled.map(s => ({ ...s, task: taskMap.get(s.taskId) })).filter(s => s.task);
  }, [scheduled, tasks]);

  /* ───── Drag & Drop ───── */

  const handleDragStart = useCallback((e: React.DragEvent, taskId: string) => {
    e.dataTransfer.setData('text/plain', taskId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleSegmentDrop = useCallback((e: React.DragEvent, segment: Segment) => {
    e.preventDefault();
    setDragOverSegment(null);
    const taskId = e.dataTransfer.getData('text/plain');
    if (!taskId) return;

    // Don't add duplicate
    if (scheduled.some(s => s.taskId === taskId)) return;

    const task = tasks.find(t => t.id === taskId);
    const dur = task?.work_for ? parseWorkFor(task.work_for) : 60;

    // Find available slot
    const segTasks = scheduled.filter(s => s.segment === segment);
    let startMinute = 0;
    if (segTasks.length > 0) {
      const sorted = [...segTasks].sort((a, b) => a.startMinute - b.startMinute);
      const last = sorted[sorted.length - 1];
      startMinute = last.startMinute + last.durationMinutes;
    }
    if (startMinute + dur > 480) startMinute = Math.max(0, 480 - dur);

    const newItem: ScheduledTask = { taskId, segment, startMinute, durationMinutes: dur };
    persist([...scheduled, newItem]);
  }, [scheduled, tasks, persist]);

  const handleRemoveScheduled = useCallback((taskId: string) => {
    persist(scheduled.filter(s => s.taskId !== taskId));
  }, [scheduled, persist]);

  /* ───── SVG Clock ───── */

  const CX = 200, CY = 200, R = 170, INNER_R = 100, TASK_R = 138;

  const nowAngle = useMemo(() => {
    const h = now.getHours();
    const m = now.getMinutes();
    const totalMinutes = h * 60 + m;
    return (totalMinutes / 1440) * 360 - 90;
  }, [now]);

  // Compute task arcs
  const taskArcs = useMemo(() => {
    return scheduledWithData.map(item => {
      const seg = SEGMENTS.find(s => s.id === item.segment)!;
      const startFrac = item.startMinute / 480;
      const durFrac = item.durationMinutes / 480;
      const startAngle = seg.startAngle + startFrac * seg.sweepAngle;
      const endAngle = startAngle + durFrac * seg.sweepAngle;
      return { ...item, startAngle, endAngle };
    });
  }, [scheduledWithData]);

  return (
    <div className={`flex-1 overflow-auto relative transition-opacity duration-200 ${scheduleLoading ? 'opacity-70 pointer-events-none' : ''}`} style={{ background: 'var(--background)' }}>
      {scheduleLoading && (
        <div
          className="absolute left-1/2 top-3 z-10 -translate-x-1/2 text-[11px] font-semibold px-3 py-1.5 rounded-full shadow-sm"
          style={{
            background: 'var(--card-bg)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-color)',
          }}
        >
          Loading schedule…
        </div>
      )}
      {/* Day Navigation */}
      <div className="flex items-center justify-center gap-3 py-4 border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => goDay(-1)}
          className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          aria-label="Previous day"
        >
          <ChevronLeft size={20} />
        </button>
        <button
          type="button"
          onClick={goToday}
          className="flex items-center gap-2 px-4 py-2 rounded-xl transition-all hover:bg-[var(--sidebar-hover)]"
          style={{
            color: isToday(currentDate) ? 'var(--primary)' : 'var(--text-primary)',
            fontWeight: 700,
            fontSize: 15,
            letterSpacing: '-0.02em',
          }}
        >
          <Calendar size={16} />
          {dayLabel(currentDate)}
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
            {dateStr}
          </span>
        </button>
        <button
          type="button"
          onClick={() => goDay(1)}
          className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          aria-label="Next day"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="flex flex-col xl:flex-row gap-6 p-6 max-w-[1400px] mx-auto">
        {/* ═══ LEFT: Clock ═══ */}
        <div className="flex-1 flex flex-col items-center">
          <div className="relative" style={{ width: 400, height: 400 }}>
            <svg
              viewBox="0 0 400 400"
              width={400}
              height={400}
              className="time-visual-clock"
            >
              <defs>
                {SEGMENTS.map(seg => (
                  <linearGradient key={seg.id} id={`grad-${seg.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={seg.color} stopOpacity={0.15} />
                    <stop offset="100%" stopColor={seg.color} stopOpacity={0.05} />
                  </linearGradient>
                ))}
                <filter id="clock-shadow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="4" stdDeviation="12" floodOpacity="0.08" />
                </filter>
                <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="3" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Background circle */}
              <circle cx={CX} cy={CY} r={R + 8} fill="var(--card-bg, #fff)" filter="url(#clock-shadow)" />
              <circle cx={CX} cy={CY} r={R + 2} fill="none" stroke="var(--border-color)" strokeWidth={1} />

              {/* Segment arcs */}
              {SEGMENTS.map(seg => {
                const isOver = dragOverSegment === seg.id;
                return (
                  <g key={seg.id}>
                    {/* Filled segment */}
                    <path
                      d={describeArcWedge(CX, CY, INNER_R, R, seg.startAngle, seg.startAngle + seg.sweepAngle)}
                      fill={`url(#grad-${seg.id})`}
                      stroke={seg.color}
                      strokeWidth={isOver ? 2.5 : 0.5}
                      strokeOpacity={isOver ? 0.8 : 0.3}
                      className="transition-all duration-300"
                      onDragOver={(e) => { e.preventDefault(); setDragOverSegment(seg.id); }}
                      onDragLeave={() => setDragOverSegment(null)}
                      onDrop={(e) => handleSegmentDrop(e, seg.id)}
                      style={{ cursor: 'default' }}
                    />
                    {/* Segment icon + label at midpoint */}
                    {(() => {
                      const midAngle = seg.startAngle + seg.sweepAngle / 2;
                      const labelR = INNER_R + (R - INNER_R) * 0.65;
                      const pos = polarToCartesian(CX, CY, labelR, midAngle);
                      const iconPos = polarToCartesian(CX, CY, INNER_R + 20, midAngle);
                      return (
                        <g>
                          <text
                            x={pos.x}
                            y={pos.y + 12}
                            textAnchor="middle"
                            fill={seg.color}
                            fontSize={9}
                            fontWeight={600}
                            opacity={0.7}
                          >
                            {seg.label}
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}

              {/* Hour ticks */}
              {Array.from({ length: 24 }, (_, i) => {
                const angle = (i / 24) * 360 - 90;
                const outer = polarToCartesian(CX, CY, R, angle);
                const inner = polarToCartesian(CX, CY, i % 6 === 0 ? R - 14 : R - 8, angle);
                const labelPos = polarToCartesian(CX, CY, R - 22, angle);
                return (
                  <g key={i}>
                    <line
                      x1={inner.x} y1={inner.y}
                      x2={outer.x} y2={outer.y}
                      stroke="var(--text-tertiary)"
                      strokeWidth={i % 6 === 0 ? 2 : 1}
                      strokeOpacity={i % 6 === 0 ? 0.5 : 0.25}
                    />
                    {i % 3 === 0 && (
                      <text
                        x={labelPos.x}
                        y={labelPos.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="var(--text-tertiary)"
                        fontSize={10}
                        fontWeight={i % 6 === 0 ? 700 : 400}
                      >
                        {i === 0 ? '0' : i}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Scheduled task arcs */}
              {taskArcs.map(arc => {
                const isHovered = hoveredSlot?.item.taskId === arc.taskId;
                const task = arc.task!;
                return (
                  <g
                    key={arc.taskId}
                    onMouseEnter={() => setHoveredSlot({ segment: arc.segment, item: arc, taskData: arc.task! })}
                    onMouseLeave={() => setHoveredSlot(null)}
                    style={{ cursor: 'pointer' }}
                  >
                    <path
                      d={describeArc(CX, CY, TASK_R, arc.startAngle, arc.endAngle)}
                      fill="none"
                      stroke={priorityColor(task.priority)}
                      strokeWidth={isHovered ? 14 : 10}
                      strokeLinecap="round"
                      opacity={isHovered ? 1 : 0.85}
                      className="transition-all duration-200"
                      filter={isHovered ? 'url(#glow)' : undefined}
                    />
                    {/* Small dot at start */}
                    {(() => {
                      const p = polarToCartesian(CX, CY, TASK_R, arc.startAngle);
                      return <circle cx={p.x} cy={p.y} r={3} fill={priorityColor(task.priority)} />;
                    })()}
                  </g>
                );
              })}

              {/* Current time hand */}
              {isToday(currentDate) && (() => {
                const handEnd = polarToCartesian(CX, CY, R - 30, nowAngle);
                const handTip = polarToCartesian(CX, CY, R - 15, nowAngle);
                return (
                  <g className="time-visual-hand">
                    <line
                      x1={CX} y1={CY}
                      x2={handEnd.x} y2={handEnd.y}
                      stroke="var(--danger, #ef4444)"
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                    <circle cx={handTip.x} cy={handTip.y} r={4} fill="var(--danger, #ef4444)" />
                    <circle cx={CX} cy={CY} r={6} fill="var(--danger, #ef4444)" />
                    <circle cx={CX} cy={CY} r={3} fill="var(--card-bg, #fff)" />
                  </g>
                );
              })()}

              {/* Center display */}
              <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--card-bg, #fff)" />
              <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--background)" opacity={0.5} />
              <text x={CX} y={CY - 12} textAnchor="middle" fill="var(--text-primary)" fontSize={22} fontWeight={800} letterSpacing="-0.04em">
                {formatTime(now.getHours(), now.getMinutes())}
              </text>
              <text x={CX} y={CY + 8} textAnchor="middle" fill="var(--text-tertiary)" fontSize={10} fontWeight={500}>
                {scheduled.length} task{scheduled.length !== 1 ? 's' : ''} scheduled
              </text>
              <text x={CX} y={CY + 22} textAnchor="middle" fill="var(--primary)" fontSize={9} fontWeight={600}>
                8 · 8 · 8
              </text>
            </svg>

            {/* Tooltip for hovered task */}
            {hoveredSlot && (
              <div
                className="absolute z-20 pointer-events-none"
                style={{
                  left: '50%',
                  top: -10,
                  transform: 'translateX(-50%)',
                }}
              >
                <div
                  className="px-3 py-2 rounded-xl shadow-lg text-[12px] max-w-[220px]"
                  style={{
                    background: 'var(--card-bg)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div className="font-semibold truncate">{hoveredSlot.taskData.title}</div>
                  <div className="flex items-center gap-2 mt-1" style={{ color: 'var(--text-tertiary)' }}>
                    <Clock size={10} />
                    {(() => {
                      const t = segmentOffsetToTime(hoveredSlot.item.segment, hoveredSlot.item.startMinute);
                      const e = segmentOffsetToTime(hoveredSlot.item.segment, hoveredSlot.item.startMinute + hoveredSlot.item.durationMinutes);
                      return `${formatTime(t.hour, t.minute)} – ${formatTime(e.hour, e.minute)}`;
                    })()}
                    <span>({hoveredSlot.item.durationMinutes}m)</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Legend */}
          <div className="flex items-center gap-5 mt-4">
            {SEGMENTS.map(seg => (
              <div key={seg.id} className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: seg.color }}>
                <div className="w-3 h-3 rounded-full" style={{ background: seg.color, opacity: 0.7 }} />
                {seg.label}
                <span style={{ color: 'var(--text-tertiary)', fontSize: 10 }}>8h</span>
              </div>
            ))}
          </div>
        </div>

        {/* ═══ RIGHT: Panels ═══ */}
        <div className="xl:w-[420px] flex flex-col gap-4">
          {/* Segment breakdown */}
          {SEGMENTS.map(seg => {
            const segTasks = scheduledWithData.filter(s => s.segment === seg.id).sort((a, b) => a.startMinute - b.startMinute);
            const totalMin = segTasks.reduce((acc, t) => acc + t.durationMinutes, 0);
            const freeMin = 480 - totalMin;
            return (
              <div
                key={seg.id}
                className="rounded-2xl overflow-hidden transition-all"
                style={{
                  background: 'var(--card-bg)',
                  border: `1px solid ${dragOverSegment === seg.id ? seg.color : 'var(--border-color)'}`,
                  boxShadow: dragOverSegment === seg.id ? `0 0 0 3px ${seg.color}22` : undefined,
                }}
                onDragOver={(e) => { e.preventDefault(); setDragOverSegment(seg.id); }}
                onDragLeave={() => setDragOverSegment(null)}
                onDrop={(e) => handleSegmentDrop(e, seg.id)}
              >
                {/* Segment header */}
                <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-color)]">
                  <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: seg.bgLight, color: seg.color }}>
                    {seg.icon}
                  </div>
                  <div className="flex-1">
                    <div className="text-[13px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>{seg.label}</div>
                    <div className="text-[10px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                      {formatTime(seg.startHour, 0)} – {formatTime(seg.endHour === 24 ? 0 : seg.endHour, 0)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-bold tabular-nums" style={{ color: seg.color }}>
                      {Math.floor(totalMin / 60)}h {totalMin % 60 > 0 ? `${totalMin % 60}m` : ''} used
                    </div>
                    <div className="text-[10px] font-medium tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      {Math.floor(freeMin / 60)}h {freeMin % 60 > 0 ? `${freeMin % 60}m` : ''} free
                    </div>
                  </div>
                </div>

                {/* Capacity bar */}
                <div className="px-4 pt-2">
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--sidebar-hover)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, (totalMin / 480) * 100)}%`, background: seg.color }}
                    />
                  </div>
                </div>

                {/* Scheduled task list */}
                <div className="p-2 flex flex-col gap-1 min-h-[48px]">
                  {segTasks.length === 0 && (
                    <div
                      className="flex items-center justify-center py-4 rounded-xl border-2 border-dashed transition-colors"
                      style={{
                        borderColor: dragOverSegment === seg.id ? seg.color : 'var(--border-color)',
                        color: 'var(--text-tertiary)',
                        fontSize: 11,
                      }}
                    >
                      Drag tasks here to schedule
                    </div>
                  )}
                  {segTasks.map(item => {
                    const task = item.task!;
                    const t = segmentOffsetToTime(item.segment, item.startMinute);
                    const e = segmentOffsetToTime(item.segment, item.startMinute + item.durationMinutes);
                    return (
                      <div
                        key={item.taskId}
                        className="group flex items-center gap-2 px-3 py-2 rounded-xl transition-all hover:shadow-sm"
                        style={{
                          background: 'var(--sidebar-hover)',
                          border: '1px solid transparent',
                        }}
                        onMouseEnter={() => setHoveredSlot({ segment: item.segment, item, taskData: task })}
                        onMouseLeave={() => setHoveredSlot(null)}
                      >
                        <div className="w-1 h-8 rounded-full shrink-0" style={{ background: priorityColor(task.priority) }} />
                        <div className="flex-1 min-w-0">
                          <div className="text-[12px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {task.title}
                          </div>
                          <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                            <span className="tabular-nums">{formatTime(t.hour, t.minute)} – {formatTime(e.hour, e.minute)}</span>
                            <span className="px-1.5 py-0.5 rounded-full" style={{ background: statusColor(task.status) + '20', color: statusColor(task.status), fontSize: 9, fontWeight: 600 }}>
                              {task.status}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveScheduled(item.taskId)}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-[var(--border-color)] transition-all"
                          style={{ color: 'var(--text-tertiary)' }}
                          aria-label="Remove from schedule"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Available tasks panel */}
          <div
            className="rounded-2xl overflow-hidden"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)' }}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-color)]">
              <Clock size={16} style={{ color: 'var(--text-secondary)' }} />
              <span className="text-[13px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>
                Available Tasks
              </span>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ color: 'var(--text-tertiary)', background: 'var(--sidebar-hover)' }}>
                {unscheduledTasks.length}
              </span>
            </div>
            <div className="p-2 max-h-[300px] overflow-auto flex flex-col gap-1">
              {unscheduledTasks.length === 0 && (
                <div className="py-6 text-center text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                  All tasks are scheduled!
                </div>
              )}
              {unscheduledTasks.map(task => (
                <div
                  key={task.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, task.id)}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl transition-all cursor-grab active:cursor-grabbing hover:shadow-sm"
                  style={{
                    background: 'var(--sidebar-hover)',
                    border: '1px solid transparent',
                  }}
                >
                  <GripVertical size={12} style={{ color: 'var(--text-tertiary)' }} className="shrink-0 opacity-50" />
                  <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: priorityColor(task.priority) }} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {task.title}
                    </div>
                    <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                      {task.work_for && <span>{task.work_for}</span>}
                      <span className="px-1.5 py-0.5 rounded-full" style={{ background: statusColor(task.status) + '20', color: statusColor(task.status), fontSize: 9, fontWeight: 600 }}>
                        {task.status}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ───────── Additional SVG helpers ───────── */

function describeArcWedge(cx: number, cy: number, innerR: number, outerR: number, startAngle: number, endAngle: number): string {
  const outerStart = polarToCartesian(cx, cy, outerR, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);
  const innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    'Z',
  ].join(' ');
}

function parseWorkFor(wf: string): number {
  if (!wf) return 60;
  const hMatch = wf.match(/(\d+)\s*h/i);
  const mMatch = wf.match(/(\d+)\s*m/i);
  let total = 0;
  if (hMatch) total += parseInt(hMatch[1]) * 60;
  if (mMatch) total += parseInt(mMatch[1]);
  if (total === 0) {
    const numOnly = parseInt(wf);
    if (!isNaN(numOnly)) total = numOnly * 60;
  }
  return total || 60;
}
