'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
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
  Search,
  Settings2,
  ArrowLeft,
} from 'lucide-react';
import Link from 'next/link';
import { Task } from '@/types';
import { api } from '@/lib/api';
import { useEntityChangeListener } from '@/lib/use-entity-change';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';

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

interface SegmentTime {
  id: Segment;
  startHour: number;
  endHour: number;
}

const DEFAULT_SEGMENT_TIMES: SegmentTime[] = [
  { id: 'work', startHour: 8, endHour: 16 },
  { id: 'personal', startHour: 16, endHour: 24 },
  { id: 'sleep', startHour: 0, endHour: 8 },
];

const SEGMENT_METADATA: Record<Segment, { label: string; icon: React.ReactNode; color: string; bgLight: string }> = {
  work: { label: 'Work', icon: <Sun size={16} />, color: '#3b82f6', bgLight: 'rgba(59,130,246,0.08)' },
  personal: { label: 'Personal & Family', icon: <Heart size={16} />, color: '#f59e0b', bgLight: 'rgba(245,158,11,0.08)' },
  sleep: { label: 'Sleep', icon: <Moon size={16} />, color: '#8b5cf6', bgLight: 'rgba(139,92,246,0.08)' },
};

interface ScheduledTask {
  taskId: string;
  segment: Segment;
  startMinute: number; // minutes offset from segment start
  durationMinutes: number;
}

function segmentOffsetToTime(segment: Segment, offset: number, segments: SegmentTime[]): { hour: number; minute: number } {
  const cfg = segments.find(s => s.id === segment) || DEFAULT_SEGMENT_TIMES.find(s => s.id === segment)!;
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
  const diff = endAngle - startAngle;
  // If task spans a full circle (edge case) we must draw two arcs or set arc flag
  const largeArc = diff > 180 ? 1 : 0;
  if (diff >= 360) {
    return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r}`;
  }
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`;
}

function describeArcWedge(cx: number, cy: number, innerR: number, outerR: number, startAngle: number, endAngle: number): string {
  const diff = endAngle - startAngle;
  if (diff <= 0) return '';
  if (diff >= 360) {
    return [
      `M ${cx} ${cy - outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy + outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy - outerR}`,
      `M ${cx} ${cy - innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy + innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy - innerR}`
    ].join(' ');
  }
  const outerStart = polarToCartesian(cx, cy, outerR, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);
  const innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const largeArc = diff > 180 ? 1 : 0;
  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    'Z',
  ].join(' ');
}

/** Legacy localStorage key (migrated once to API per day). */
const LEGACY_SCHED_PREFIX = 'tv_sched_';
const AVAILABLE_TASKS_PAGE_SIZE = 10;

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
      startMinute: Number.isFinite(sm) ? Math.max(0, Math.floor(sm)) : 0,
      durationMinutes: Number.isFinite(dm) ? Math.max(1, Math.floor(dm)) : 60,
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

/** Hide from Available Tasks — DB uses "Completed"; tolerate casing/whitespace. */
function isTaskCompletedStatus(status: string | undefined): boolean {
  return String(status ?? '')
    .trim()
    .toLowerCase() === 'completed';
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

/* ═══════════════════ COMPONENT ═══════════════════ */

interface Props {
  tasks: Task[];
  workspaceId: string;
  userId: string;
}

export default function TimeVisualView({ tasks, workspaceId, userId }: Props) {
  const { currentWorkspace } = useWorkspace();
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [scheduled, setScheduled] = useState<ScheduledTask[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [dragOverSegment, setDragOverSegment] = useState<Segment | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<{ segment: Segment; item: ScheduledTask; taskData: Task } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [availableSearch, setAvailableSearch] = useState('');
  const [availablePage, setAvailablePage] = useState(1);
  const [segments, setSegments] = useState<SegmentTime[]>(DEFAULT_SEGMENT_TIMES);
  const [isEditingSettings, setIsEditingSettings] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);

  const saveGen = useRef(0);
  const loadGen = useRef(0);

  const dateStr = fmtDMY(currentDate);

  // Live clock tick
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Fetch Segment Settings
  useEffect(() => {
    let mounted = true;
    api.userSettings.get().then((data) => {
      if (!mounted) return;
      if (data.timeVisualSegments && Array.isArray(data.timeVisualSegments) && data.timeVisualSegments.length > 0) {
        setSegments(data.timeVisualSegments as SegmentTime[]);
      }
      setSettingsLoading(false);
    }).catch(err => {
      console.error('Failed to load user settings:', err);
      if (mounted) setSettingsLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  const handleSaveSettings = async (newSegments: SegmentTime[]) => {
    setSegments(newSegments);
    setIsEditingSettings(false);
    try {
      await api.userSettings.update({ timeVisualSegments: newSegments });
    } catch (err) {
      console.error('Failed to save user settings:', err);
    }
  };

  const loadSchedule = useCallback(async () => {
    if (!workspaceId || !userId) {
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
            } catch {}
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

  const unscheduledTasks = useMemo(() => {
    const scheduledIds = new Set(scheduled.map(s => s.taskId));
    return tasks.filter(t => {
      if (scheduledIds.has(t.id)) return false;
      if (isTaskCompletedStatus(t.status)) return false;
      return true;
    });
  }, [tasks, scheduled]);

  const filteredAvailableTasks = useMemo(() => {
    const q = availableSearch.trim().toLowerCase();
    if (!q) return unscheduledTasks;
    return unscheduledTasks.filter((t) => t.title.toLowerCase().includes(q));
  }, [unscheduledTasks, availableSearch]);

  const availableTotalPages = Math.max(1, Math.ceil(filteredAvailableTasks.length / AVAILABLE_TASKS_PAGE_SIZE));

  useEffect(() => {
    setAvailablePage((p) => Math.min(Math.max(1, p), availableTotalPages));
  }, [availableTotalPages]);

  useEffect(() => {
    setAvailablePage(1);
  }, [availableSearch]);

  const paginatedAvailableTasks = useMemo(() => {
    const start = (availablePage - 1) * AVAILABLE_TASKS_PAGE_SIZE;
    return filteredAvailableTasks.slice(start, start + AVAILABLE_TASKS_PAGE_SIZE);
  }, [filteredAvailableTasks, availablePage]);

  const scheduledWithData = useMemo(() => {
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    return scheduled.map(s => ({ ...s, task: taskMap.get(s.taskId) })).filter(s => s.task);
  }, [scheduled, tasks]);

  /* ───── Drag & Drop ───── */

  const handleDragStart = useCallback((e: React.DragEvent, taskId: string) => {
    e.dataTransfer.setData('text/plain', taskId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleSegmentDrop = useCallback((e: React.DragEvent, segmentId: Segment) => {
    e.preventDefault();
    setDragOverSegment(null);
    const taskId = e.dataTransfer.getData('text/plain');
    if (!taskId) return;

    if (scheduled.some(s => s.taskId === taskId)) return;

    const task = tasks.find(t => t.id === taskId);
    const dur = task?.work_for ? parseWorkFor(task.work_for) : 60;

    const segCfg = segments.find(s => s.id === segmentId);
    if (!segCfg) return;
    const maxCapacity = (segCfg.endHour <= segCfg.startHour ? (segCfg.endHour + 24 - segCfg.startHour) : (segCfg.endHour - segCfg.startHour)) * 60;

    const segTasks = scheduled.filter(s => s.segment === segmentId);
    let startMinute = 0;
    if (segTasks.length > 0) {
      const sorted = [...segTasks].sort((a, b) => a.startMinute - b.startMinute);
      const last = sorted[sorted.length - 1];
      startMinute = last.startMinute + last.durationMinutes;
    }
    if (startMinute + dur > maxCapacity) startMinute = Math.max(0, maxCapacity - dur);

    const newItem: ScheduledTask = { taskId, segment: segmentId, startMinute, durationMinutes: dur };
    persist([...scheduled, newItem]);
  }, [scheduled, tasks, persist, segments]);

  const handleRemoveScheduled = useCallback((taskId: string) => {
    persist(scheduled.filter(s => s.taskId !== taskId));
  }, [scheduled, persist]);

  /* ───── SVG dual clocks calculation───── */

  const CX = 200, CY = 200, R = 170, INNER_R = 100, TASK_R = 138;

  function hourToAngle12(h: number): number {
    return (h / 12) * 360 - 90;
  }

  const nowAngleAM = useMemo(() => {
    const h = now.getHours();
    const m = now.getMinutes();
    if (h >= 12) return null;
    return hourToAngle12(h + m / 60);
  }, [now]);

  const nowAnglePM = useMemo(() => {
    const h = now.getHours();
    const m = now.getMinutes();
    if (h < 12) return null;
    return hourToAngle12((h - 12) + m / 60);
  }, [now]);

  // Dynamic wedges
  const renderDynamicWedges = (isPM: boolean) => {
    const clockStartH = isPM ? 12 : 0;
    const clockEndH = isPM ? 24 : 12;

    const parts: { id: Segment; start: number; end: number }[] = [];
    for (const s of segments) {
      if (s.endHour <= s.startHour && s.endHour !== s.startHour) {
        parts.push({ id: s.id, start: s.startHour, end: 24 });
        parts.push({ id: s.id, start: 0, end: s.endHour });
      } else {
        parts.push({ id: s.id, start: s.startHour, end: s.endHour });
      }
    }

    return parts.map((p, idx) => {
      const overlapStart = Math.max(p.start, clockStartH);
      const overlapEnd = Math.min(p.end, clockEndH);
      if (overlapStart >= overlapEnd) return null;

      const faceStart = overlapStart - clockStartH;
      const faceEnd = overlapEnd - clockStartH;

      const meta = SEGMENT_METADATA[p.id];
      const isDrag = dragOverSegment === p.id;
      return (
        <path
          key={`${p.id}-${idx}`}
          d={describeArcWedge(CX, CY, INNER_R, R, hourToAngle12(faceStart), hourToAngle12(faceEnd))}
          fill={`url(#tv-${isPM ? 'pm' : 'am'}-${p.id})`} stroke={meta.color}
          strokeWidth={isDrag ? 2.5 : 0.5}
          strokeOpacity={isDrag ? 0.85 : 0.35}
          className="transition-all duration-300"
          onDragOver={(e) => { e.preventDefault(); setDragOverSegment(p.id); }}
          onDragLeave={() => setDragOverSegment(null)}
          onDrop={(e) => handleSegmentDrop(e, p.id)}
        />
      );
    });
  };

  const getTaskArcs = (isPM: boolean) => {
    const arcs: Array<typeof scheduledWithData[0] & { startAngle: number; endAngle: number }> = [];
    for (const item of scheduledWithData) {
      const segCfg = segments.find(s => s.id === item.segment);
      if (!segCfg) continue;
      
      const absStartH = segCfg.startHour + item.startMinute / 60;
      const absEndH = absStartH + item.durationMinutes / 60;
      
      const drawOverlap = (sH: number, eH: number) => {
        const cStart = isPM ? 12 : 0;
        const cEnd = isPM ? 24 : 12;
        const oS = Math.max(sH, cStart);
        const oE = Math.min(eH, cEnd);
        if (oS < oE) {
          arcs.push({ ...item, startAngle: hourToAngle12(oS - cStart), endAngle: hourToAngle12(oE - cStart) });
        }
      };

      if (absEndH > 24) {
        drawOverlap(absStartH, 24);
        drawOverlap(0, absEndH - 24);
      } else {
        drawOverlap(absStartH, absEndH);
      }
    }
    return arcs;
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const taskArcsAM = useMemo(() => getTaskArcs(false), [scheduledWithData, segments]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const taskArcsPM = useMemo(() => getTaskArcs(true), [scheduledWithData, segments]);

  if (settingsLoading) {
    return <div className="flex-1 flex items-center justify-center text-[var(--text-tertiary)]">Loading segments config...</div>;
  }

  return (
    <div className={`flex-1 flex flex-col min-h-0 overflow-hidden relative transition-opacity duration-200 ${scheduleLoading ? 'opacity-70 pointer-events-none' : ''}`} style={{ background: 'var(--background)' }}>
      {scheduleLoading && (
        <div
          className="absolute left-1/2 top-3 z-10 -translate-x-1/2 text-[11px] font-semibold px-3 py-1.5 rounded-full shadow-sm"
          style={{ background: 'var(--card-bg)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}
        >
          Loading schedule…
        </div>
      )}
      
      {/* Header and Day Navigation */}
      <header
        className="shrink-0 border-b border-[var(--border-color)] px-4 sm:px-5 py-3 relative flex items-center justify-between gap-3 flex-wrap"
        style={{
          background: 'var(--header-bg)',
          backdropFilter: 'var(--vibrancy)',
          WebkitBackdropFilter: 'var(--vibrancy)',
        }}
      >
        <div className="flex items-center gap-3">
          <Link
            href={getWorkspaceUrl(currentWorkspace)}
            className="flex items-center justify-center rounded-xl p-2 hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-secondary)]"
            title="Back to tasks"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="flex items-center gap-2 min-w-0">
            <Clock size={18} className="shrink-0" style={{ color: 'var(--primary)' }} />
            <h1 className="text-[15px] sm:text-[16px] font-bold tracking-tight truncate hidden lg:block" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
              Time Visual
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 mx-auto sm:mx-0 order-first sm:order-none w-full sm:w-auto justify-center">
          <button type="button" onClick={() => goDay(-1)} className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-secondary)]">
            <ChevronLeft size={20} />
          </button>
          <button type="button" onClick={goToday} className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl transition-all hover:bg-[var(--sidebar-hover)]" style={{ color: isToday(currentDate) ? 'var(--primary)' : 'var(--text-primary)', fontWeight: 700, fontSize: 15, letterSpacing: '-0.02em' }}>
            <Calendar size={16} className="hidden sm:block" />
            {dayLabel(currentDate)}
            <span className="text-[11px] sm:text-[12px] font-medium text-[var(--text-tertiary)] ml-1">{dateStr}</span>
          </button>
          <button type="button" onClick={() => goDay(1)} className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-secondary)]">
            <ChevronRight size={20} />
          </button>
        </div>

        <div className="hidden sm:flex items-center justify-end min-w-[120px]">
          <span className="text-[11px] sm:text-[12px] font-medium text-[var(--text-tertiary)]">
            8h work · 8h rest · 8h life
          </span>
        </div>
      </header>

      <div className="flex-1 overflow-auto p-4 lg:p-6 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 max-w-[1800px] mx-auto min-h-full items-start">
          
          {/* Clocks container */}
          <div className="flex flex-col sm:flex-row lg:flex-col gap-12 xl:col-span-1 items-center justify-center lg:order-1 order-1 w-full overflow-x-auto pb-4 lg:pb-0">
            {/* AM Clock */}
            <div className="relative shrink-0 pt-8" style={{ width: 340 }}>
              <div className="text-center mb-2">
                <div className="flex items-center justify-center gap-2">
                  <Moon size={14} style={{ color: '#8b5cf6' }} />
                  <span className="text-[12px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>AM · 0:00–12:00</span>
                </div>
              </div>
              <svg viewBox="0 0 400 400" width={340} height={340} className="time-visual-clock">
                <defs>
                  {fragmentsGradients('am', segments)}
                  <filter id="tv-shadow"><feDropShadow dx="0" dy="4" stdDeviation="12" floodOpacity="0.08" /></filter>
                  <filter id="tv-glow"><feGaussianBlur stdDeviation="3" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                </defs>
                <circle cx={CX} cy={CY} r={R + 8} fill="var(--card-bg, #fff)" filter="url(#tv-shadow)" />
                <circle cx={CX} cy={CY} r={R + 2} fill="none" stroke="var(--border-color)" strokeWidth={1} />
                {renderDynamicWedges(false)}
                {Array.from({ length: 12 }, (_, i) => {
                  const h = i; 
                  const angle = hourToAngle12(h);
                  const outer = polarToCartesian(CX, CY, R, angle);
                  const inner = polarToCartesian(CX, CY, i % 3 === 0 ? R - 14 : R - 8, angle);
                  const labelPos = polarToCartesian(CX, CY, R - 24, angle);
                  const label = h === 0 ? '12' : String(h);
                  return (
                    <g key={`am-${h}`}>
                      <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="var(--text-tertiary)" strokeWidth={i % 3 === 0 ? 2 : 1} strokeOpacity={i % 3 === 0 ? 0.5 : 0.2} />
                      {i % 3 === 0 && <text x={labelPos.x} y={labelPos.y} textAnchor="middle" dominantBaseline="central" fill="var(--text-tertiary)" fontSize={10} fontWeight={700}>{label}</text>}
                    </g>
                  );
                })}
                {taskArcsAM.map((arc) => {
                  const isHovered = hoveredSlot?.item.taskId === arc.taskId;
                  const task = arc.task!;
                  // Pad angles by 1.5 deg on each side to create visual gap between adjacent arcs
                  const GAP = 1.5;
                  const sa = arc.startAngle + GAP;
                  const ea = arc.endAngle - GAP;
                  if (ea <= sa) return null;
                  return (
                    <g key={`am-task-${arc.taskId}`}
                      onMouseEnter={(e) => { setHoveredSlot({ segment: arc.segment, item: arc, taskData: task }); setTooltipPos({ x: e.clientX, y: e.clientY }); }}
                      onMouseMove={(e) => setTooltipPos({ x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => { setHoveredSlot(null); setTooltipPos(null); }}
                      onClick={(e) => { setHoveredSlot({ segment: arc.segment, item: arc, taskData: task }); setTooltipPos({ x: e.clientX, y: e.clientY }); }}
                      style={{ cursor: 'pointer' }}>
                      <path
                        d={describeArc(CX, CY, TASK_R, sa, ea)}
                        fill="none"
                        stroke={priorityColor(task.priority)}
                        strokeWidth={isHovered ? 14 : 10}
                        strokeLinecap="round"
                        opacity={isHovered ? 1 : 0.8}
                        style={{ transition: 'stroke-width 0.2s ease, opacity 0.2s ease, filter 0.2s ease' }}
                        filter={isHovered ? 'url(#tv-glow)' : undefined}
                      />
                      {(() => { const p = polarToCartesian(CX, CY, TASK_R, sa); return <circle cx={p.x} cy={p.y} r={2.5} fill={priorityColor(task.priority)} opacity={0.7} />; })()}
                    </g>
                  );
                })}
                {isToday(currentDate) && nowAngleAM !== null && (() => {
                  const handEnd = polarToCartesian(CX, CY, R - 28, nowAngleAM);
                  const handTip = polarToCartesian(CX, CY, R - 14, nowAngleAM);
                  return (
                    <g className="time-visual-hand">
                      <line x1={CX} y1={CY} x2={handEnd.x} y2={handEnd.y} stroke="var(--danger, #ef4444)" strokeWidth={2} strokeLinecap="round" />
                      <circle cx={handTip.x} cy={handTip.y} r={4} fill="var(--danger, #ef4444)" />
                      <circle cx={CX} cy={CY} r={5} fill="var(--danger, #ef4444)" />
                      <circle cx={CX} cy={CY} r={2.5} fill="var(--card-bg, #fff)" />
                    </g>
                  );
                })()}
                <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--card-bg, #fff)" />
                <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--background)" opacity={0.45} />
                <text x={CX} y={CY - 10} textAnchor="middle" fill="var(--text-primary)" fontSize={20} fontWeight={800} letterSpacing="-0.04em">{formatTime(now.getHours(), now.getMinutes())}</text>
                <text x={CX} y={CY + 10} textAnchor="middle" fill="var(--text-tertiary)" fontSize={9} fontWeight={500}>AM</text>
              </svg>
            </div>

            {/* PM Clock */}
            <div className="relative shrink-0 pt-8" style={{ width: 340 }}>
              <div className="text-center mb-2">
                <div className="flex items-center justify-center gap-2">
                  <Sun size={14} style={{ color: '#f59e0b' }} />
                  <span className="text-[12px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>PM · 12:00–24:00</span>
                </div>
              </div>
              <svg viewBox="0 0 400 400" width={340} height={340} className="time-visual-clock">
                <defs>
                  {fragmentsGradients('pm', segments)}
                </defs>
                <circle cx={CX} cy={CY} r={R + 8} fill="var(--card-bg, #fff)" filter="url(#tv-shadow)" />
                <circle cx={CX} cy={CY} r={R + 2} fill="none" stroke="var(--border-color)" strokeWidth={1} />
                {renderDynamicWedges(true)}
                {Array.from({ length: 12 }, (_, i) => {
                  const faceH = i;
                  const wallH = faceH === 0 ? 12 : faceH + 12;
                  const angle = hourToAngle12(faceH);
                  const outer = polarToCartesian(CX, CY, R, angle);
                  const inner = polarToCartesian(CX, CY, i % 3 === 0 ? R - 14 : R - 8, angle);
                  const labelPos = polarToCartesian(CX, CY, R - 24, angle);
                  return (
                    <g key={`pm-${faceH}`}>
                      <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="var(--text-tertiary)" strokeWidth={i % 3 === 0 ? 2 : 1} strokeOpacity={i % 3 === 0 ? 0.5 : 0.2} />
                      {i % 3 === 0 && <text x={labelPos.x} y={labelPos.y} textAnchor="middle" dominantBaseline="central" fill="var(--text-tertiary)" fontSize={10} fontWeight={700}>{wallH}</text>}
                    </g>
                  );
                })}
                {taskArcsPM.map((arc) => {
                  const isHovered = hoveredSlot?.item.taskId === arc.taskId;
                  const task = arc.task!;
                  const GAP = 1.5;
                  const sa = arc.startAngle + GAP;
                  const ea = arc.endAngle - GAP;
                  if (ea <= sa) return null;
                  return (
                    <g key={`pm-task-${arc.taskId}`}
                      onMouseEnter={(e) => { setHoveredSlot({ segment: arc.segment, item: arc, taskData: task }); setTooltipPos({ x: e.clientX, y: e.clientY }); }}
                      onMouseMove={(e) => setTooltipPos({ x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => { setHoveredSlot(null); setTooltipPos(null); }}
                      onClick={(e) => { setHoveredSlot({ segment: arc.segment, item: arc, taskData: task }); setTooltipPos({ x: e.clientX, y: e.clientY }); }}
                      style={{ cursor: 'pointer' }}>
                      <path
                        d={describeArc(CX, CY, TASK_R, sa, ea)}
                        fill="none"
                        stroke={priorityColor(task.priority)}
                        strokeWidth={isHovered ? 14 : 10}
                        strokeLinecap="round"
                        opacity={isHovered ? 1 : 0.8}
                        style={{ transition: 'stroke-width 0.2s ease, opacity 0.2s ease, filter 0.2s ease' }}
                        filter={isHovered ? 'url(#tv-glow)' : undefined}
                      />
                      {(() => { const p = polarToCartesian(CX, CY, TASK_R, sa); return <circle cx={p.x} cy={p.y} r={2.5} fill={priorityColor(task.priority)} opacity={0.7} />; })()}
                    </g>
                  );
                })}
                {isToday(currentDate) && nowAnglePM !== null && (() => {
                  const handEnd = polarToCartesian(CX, CY, R - 28, nowAnglePM);
                  const handTip = polarToCartesian(CX, CY, R - 14, nowAnglePM);
                  return (
                    <g className="time-visual-hand">
                      <line x1={CX} y1={CY} x2={handEnd.x} y2={handEnd.y} stroke="var(--danger, #ef4444)" strokeWidth={2} strokeLinecap="round" />
                      <circle cx={handTip.x} cy={handTip.y} r={4} fill="var(--danger, #ef4444)" />
                      <circle cx={CX} cy={CY} r={5} fill="var(--danger, #ef4444)" />
                      <circle cx={CX} cy={CY} r={2.5} fill="var(--card-bg, #fff)" />
                    </g>
                  );
                })()}
                <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--card-bg, #fff)" />
                <circle cx={CX} cy={CY} r={INNER_R - 5} fill="var(--background)" opacity={0.45} />
                <text x={CX} y={CY - 10} textAnchor="middle" fill="var(--text-primary)" fontSize={20} fontWeight={800} letterSpacing="-0.04em">{formatTime(now.getHours(), now.getMinutes())}</text>
                <text x={CX} y={CY + 10} textAnchor="middle" fill="var(--text-tertiary)" fontSize={9} fontWeight={500}>PM</text>
              </svg>
            </div>
            {/* Floating tooltip — fixed position, no layout shift */}
            {hoveredSlot && tooltipPos && typeof document !== 'undefined' && createPortal(
              <div
                style={{
                  position: 'fixed',
                  left: tooltipPos.x + 14,
                  top: tooltipPos.y - 12,
                  zIndex: 9999,
                  pointerEvents: 'none',
                  background: 'var(--card-bg-solid, var(--card-bg))',
                  border: '1px solid var(--border-color)',
                  borderRadius: 12,
                  padding: '10px 14px',
                  boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
                  minWidth: 180,
                  maxWidth: 260,
                  backdropFilter: 'blur(8px)',
                  WebkitBackdropFilter: 'blur(8px)',
                  animation: 'tvTooltipIn 0.15s ease',
                }}
              >
                <style>{`@keyframes tvTooltipIn { from { opacity:0; transform:translateY(4px) } to { opacity:1; transform:translateY(0) } }`}</style>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {hoveredSlot.taskData.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  <Clock size={11} />
                  {(() => {
                    const t = segmentOffsetToTime(hoveredSlot.item.segment, hoveredSlot.item.startMinute, segments);
                    const e = segmentOffsetToTime(hoveredSlot.item.segment, hoveredSlot.item.startMinute + hoveredSlot.item.durationMinutes, segments);
                    return `${formatTime(t.hour, t.minute)} – ${formatTime(e.hour, e.minute)}`;
                  })()}
                  <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>({hoveredSlot.item.durationMinutes}m)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div style={{ width: 8, height: 8, borderRadius: 3, background: priorityColor(hoveredSlot.taskData.priority), flexShrink: 0 }} />
                  <span style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {hoveredSlot.item.segment} · {hoveredSlot.taskData.priority}
                  </span>
                </div>
              </div>,
              document.body
            )}
          </div>

          {/* ═══ MIDDLE: Available Tasks ═══ */}
          <div className="xl:col-span-1 lg:col-span-1 flex flex-col min-h-0 bg-[var(--card-bg)] rounded-2xl border border-[var(--border-color)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-color)] space-y-3 shadow-sm z-10">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 flex-wrap">
                  <Clock size={16} style={{ color: 'var(--text-secondary)' }} />
                  <span className="text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>Available Tasks</span>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full" style={{ color: 'var(--text-tertiary)', background: 'var(--sidebar-hover)' }}>{unscheduledTasks.length}</span>
                </div>
              </div>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--text-tertiary)]" />
                <input
                  type="search" value={availableSearch} onChange={(e) => setAvailableSearch(e.target.value)}
                  placeholder="Search by task name…"
                  className="w-full rounded-xl border border-[var(--border-color)] py-2 pl-9 pr-3 text-[12px] font-medium outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)] bg-[var(--background)] text-[var(--text-primary)]"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1">
              {unscheduledTasks.length === 0 && <div className="py-8 text-center text-[12px] text-[var(--text-tertiary)]">All tasks are scheduled!</div>}
              {unscheduledTasks.length > 0 && filteredAvailableTasks.length === 0 && <div className="py-8 text-center text-[12px] text-[var(--text-tertiary)]">No tasks match your search.</div>}
              {paginatedAvailableTasks.map(task => (
                <div
                  key={task.id} draggable onDragStart={(e) => handleDragStart(e, task.id)}
                  className="flex items-center gap-2 px-3 py-3 rounded-xl transition-all cursor-grab active:cursor-grabbing hover:shadow-sm bg-[var(--sidebar-hover)] border border-transparent"
                >
                  <GripVertical size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0 opacity-50" />
                  <div className="w-1.5 h-full min-h-[20px] rounded-full shrink-0" style={{ background: priorityColor(task.priority) }} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-semibold truncate text-[var(--text-primary)]">{task.title}</div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--text-tertiary)]">
                      {task.work_for && <span>{task.work_for}</span>}
                      <span className="px-1.5 py-0.5 rounded-md" style={{ background: statusColor(task.status) + '15', color: statusColor(task.status), fontWeight: 600 }}>{task.status}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {unscheduledTasks.length > 0 && filteredAvailableTasks.length > 0 && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-[var(--border-color)] bg-[var(--sidebar-hover)]">
                <button type="button" disabled={availablePage <= 1} onClick={() => setAvailablePage(p => Math.max(1, p - 1))} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold disabled:opacity-40 hover:bg-[var(--border-color)] transition-colors text-[var(--text-secondary)]">
                  <ChevronLeft size={16} /> Prev
                </button>
                <span className="text-[11px] font-medium text-[var(--text-tertiary)] tabular-nums">Page {availablePage} / {availableTotalPages}</span>
                <button type="button" disabled={availablePage >= availableTotalPages} onClick={() => setAvailablePage(p => Math.min(availableTotalPages, p + 1))} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold disabled:opacity-40 hover:bg-[var(--border-color)] transition-colors text-[var(--text-secondary)]">
                  Next <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>

          {/* ═══ RIGHT: Segments & Settings ═══ */}
          <div className="xl:col-span-1 lg:col-span-1 flex flex-col min-h-0 lg:order-3 order-3">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[15px] font-bold text-[var(--text-primary)] tracking-tight">Time Segments</h3>
              <button onClick={() => setIsEditingSettings(!isEditingSettings)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--sidebar-hover)] hover:bg-[var(--border-color)] text-[var(--text-secondary)] transition-all font-semibold text-[12px]">
                <Settings2 size={14} />
                {isEditingSettings ? 'Cancel' : 'Configure'}
              </button>
            </div>

            {isEditingSettings ? (
              <SegmentEditor segments={segments} onSave={handleSaveSettings} onCancel={() => setIsEditingSettings(false)} />
            ) : (
              <div className="flex flex-col gap-4 overflow-y-auto pr-2 pb-6">
                {segments.map(seg => {
                  const meta = SEGMENT_METADATA[seg.id];
                  const segTasks = scheduledWithData.filter(s => s.segment === seg.id).sort((a, b) => a.startMinute - b.startMinute);
                  const totalMin = segTasks.reduce((acc, t) => acc + t.durationMinutes, 0);
                  const capacityMin = (seg.endHour <= seg.startHour ? (seg.endHour + 24 - seg.startHour) : (seg.endHour - seg.startHour)) * 60;
                  const freeMin = Math.max(0, capacityMin - totalMin);

                  return (
                    <div key={seg.id} className="rounded-2xl overflow-hidden transition-all bg-[var(--card-bg)] shadow-sm hover:shadow" style={{ border: `1px solid ${dragOverSegment === seg.id ? meta.color : 'var(--border-color)'}` }} onDragOver={(e) => { e.preventDefault(); setDragOverSegment(seg.id); }} onDragLeave={() => setDragOverSegment(null)} onDrop={(e) => handleSegmentDrop(e, seg.id)}>
                      <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-color)]">
                        <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: meta.bgLight, color: meta.color }}>
                          {meta.icon}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[14px] font-bold truncate text-[var(--text-primary)]">{meta.label}</div>
                          <div className="text-[11px] font-medium text-[var(--text-tertiary)]">
                            {formatTime(seg.startHour, 0)} – {formatTime(seg.endHour, 0)} ({Math.round(capacityMin / 60)}h)
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[12px] font-bold tabular-nums" style={{ color: meta.color }}>{Math.floor(totalMin / 60)}h {totalMin % 60 > 0 ? `${totalMin % 60}m` : ''} used</div>
                          <div className="text-[11px] font-medium tabular-nums text-[var(--text-tertiary)]">{Math.floor(freeMin / 60)}h {freeMin % 60 > 0 ? `${freeMin % 60}m` : ''} free</div>
                        </div>
                      </div>
                      <div className="px-4 py-2">
                        <div className="h-1.5 rounded-full overflow-hidden bg-[var(--sidebar-hover)]">
                          <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, (totalMin / Math.max(1, capacityMin)) * 100)}%`, background: meta.color }} />
                        </div>
                      </div>
                      <div className="p-3 flex flex-col gap-2 min-h-[64px]">
                        {segTasks.length === 0 && (
                          <div className="flex items-center justify-center py-5 rounded-xl border-2 border-dashed transition-colors" style={{ borderColor: dragOverSegment === seg.id ? meta.color : 'var(--border-color)', color: 'var(--text-tertiary)', fontSize: 12 }}>Drag tasks here</div>
                        )}
                        {segTasks.map(item => {
                          const task = item.task!;
                          const t = segmentOffsetToTime(item.segment, item.startMinute, segments);
                          const e = segmentOffsetToTime(item.segment, item.startMinute + item.durationMinutes, segments);
                          return (
                            <div key={item.taskId} className="group flex items-center gap-2 px-3 py-2 rounded-xl transition-all hover:bg-[var(--sidebar-hover)] border border-[var(--border-color)] hover:border-transparent">
                              <div className="w-1 h-8 rounded-full shrink-0" style={{ background: priorityColor(task.priority) }} />
                              <div className="flex-1 min-w-0">
                                <div className="text-[13px] font-semibold truncate text-[var(--text-primary)]">{task.title}</div>
                                <div className="flex items-center gap-2 text-[11px] text-[var(--text-tertiary)] mt-0.5">
                                  <span className="tabular-nums font-medium">{formatTime(t.hour, t.minute)} – {formatTime(e.hour, e.minute)}</span>
                                </div>
                              </div>
                              <button type="button" onClick={() => handleRemoveScheduled(item.taskId)} className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-[var(--border-color)] text-[var(--text-tertiary)] transition-all">
                                <X size={14} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function fragmentsGradients(prefix: string, segments: SegmentTime[]) {
  return segments.map(seg => {
    const meta = SEGMENT_METADATA[seg.id];
    return (
      <linearGradient key={`grad-${prefix}-${seg.id}`} id={`tv-${prefix}-${seg.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor={meta.color} stopOpacity={0.18} />
        <stop offset="100%" stopColor={meta.color} stopOpacity={0.06} />
      </linearGradient>
    );
  });
}

function SegmentEditor({ segments, onSave, onCancel }: { segments: SegmentTime[], onSave: (s: SegmentTime[]) => void, onCancel: () => void }) {
  const [local, setLocal] = useState([...segments]);

  const update = (id: Segment, field: 'startHour' | 'endHour', val: number) => {
    setLocal(prev => prev.map(p => p.id === id ? { ...p, [field]: val } : p));
  };

  return (
    <div className="p-4 rounded-2xl bg-[var(--sidebar-hover)] border border-[var(--border-color)] flex flex-col gap-4">
      <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">Configure Time Segments (Hours 0-24)</h4>
      {local.map(seg => {
        const meta = SEGMENT_METADATA[seg.id];
        return (
          <div key={seg.id} className="flex flex-col gap-2 p-3 bg-[var(--card-bg)] rounded-xl border border-[var(--border-color)]">
            <div className="flex items-center gap-2">
              <span style={{ color: meta.color }}>{meta.icon}</span>
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">{meta.label}</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1">
                <label className="text-[10px] font-medium text-[var(--text-tertiary)] uppercase tracking-wider mb-1 block">Start Hour</label>
                <input type="number" min={0} max={24} value={seg.startHour} onChange={e => update(seg.id, 'startHour', parseInt(e.target.value) || 0)} className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--primary)]" />
              </div>
              <div className="flex-1">
                <label className="text-[10px] font-medium text-[var(--text-tertiary)] uppercase tracking-wider mb-1 block">End Hour</label>
                <input type="number" min={0} max={24} value={seg.endHour} onChange={e => update(seg.id, 'endHour', parseInt(e.target.value) || 0)} className="w-full bg-[var(--background)] border border-[var(--border-color)] rounded-lg px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--primary)]" />
              </div>
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-3 mt-2">
        <button onClick={onCancel} className="flex-1 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--card-bg)] hover:bg-[var(--sidebar-hover)] text-[12px] font-semibold text-[var(--text-primary)] transition-all">Cancel</button>
        <button onClick={() => onSave(local)} className="flex-1 py-2 rounded-xl bg-[var(--primary)] hover:opacity-90 text-[12px] font-semibold text-white transition-all shadow-sm">Save Changes</button>
      </div>
    </div>
  );
}
