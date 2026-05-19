'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Task } from '@/types';
import NavWordmark from '@/components/NavWordmark';
import { X, ChevronLeft, Calendar, CheckCircle2, Clock, AlertCircle, Circle, ZoomIn, ZoomOut } from 'lucide-react';

// ── Config ───────────────────────────────────────────────────────────────────
const LIFE_EXPECTANCY_DEFAULT = 90;
const WEEKS_PER_YEAR = 52;
const API_BASE = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';

async function userSettingsFetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { 'Content-Type': 'application/json' }, credentials: 'include', ...opts });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
}

type CalView = 'week' | 'month' | 'year';

const DEFAULT_COLORS = {
  past: '#007aff',
  current: '#34c759',
  future: '#8e8e93',
  task: '#ff9500',
};

const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// ── Helpers ──────────────────────────────────────────────────────────────────
function hexWithOpacity(hex: string, alpha: number): string {
  if (!hex.startsWith('#') || hex.length < 7) return `rgba(142,142,147,${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function parseTaskDate(d: string): Date | null {
  if (!d) return null;
  const ddmm = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmm) return new Date(+ddmm[3], +ddmm[2] - 1, +ddmm[1]);
  const iso = new Date(d);
  return isNaN(iso.getTime()) ? null : iso;
}

function weekIndexForDate(birthDate: Date, targetDate: Date): number {
  return Math.floor((targetDate.getTime() - birthDate.getTime()) / (7 * 86_400_000));
}

function dateForWeekIndex(birthDate: Date, index: number): Date {
  const d = new Date(birthDate);
  d.setDate(d.getDate() + index * 7);
  d.setHours(0, 0, 0, 0);
  return d;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getStatusColor(status: string): string {
  const s = (status || '').toLowerCase();
  if (s.includes('done') || s.includes('complete') || s.includes('finish')) return 'var(--success)';
  if (s.includes('progress') || s.includes('doing') || s.includes('active')) return 'var(--primary)';
  if (s.includes('overdue') || s.includes('late')) return 'var(--danger)';
  return 'var(--text-secondary)';
}

function StatusIcon({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  if (s.includes('done') || s.includes('complete') || s.includes('finish'))
    return <CheckCircle2 size={12} style={{ color: 'var(--success)' }} />;
  if (s.includes('progress') || s.includes('doing') || s.includes('active'))
    return <Clock size={12} style={{ color: 'var(--primary)' }} />;
  if (s.includes('overdue') || s.includes('late'))
    return <AlertCircle size={12} style={{ color: 'var(--danger)' }} />;
  return <Circle size={12} style={{ color: 'var(--text-tertiary)' }} />;
}

function getTaskDates(task: Task): Date[] {
  const dates: Date[] = [];
  for (const key of ['created_at', 'estimate_deadline', 'start_date', 'end_date'] as const) {
    const v = task[key];
    if (v) { const d = parseTaskDate(v); if (d) dates.push(d); }
  }
  return dates;
}

// ── Types ────────────────────────────────────────────────────────────────────
interface CellPopup {
  label: string;
  sublabel: string;
  tasks: Task[];
  x: number;
  y: number;
}

// ── Component ────────────────────────────────────────────────────────────────
export default function LifeCalendarPage() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const router = useRouter();

  const [birthYear, setBirthYear] = useState<number>(1990);
  const [birthMonth, setBirthMonth] = useState<number>(0);
  const [birthDay, setBirthDay] = useState<number>(1);
  const [lifeExpectancy, setLifeExpectancy] = useState<number>(LIFE_EXPECTANCY_DEFAULT);
  const [calView, setCalView] = useState<CalView>(() => {
    if (typeof window === 'undefined') return 'week';
    return (localStorage.getItem('life_calendar_view') as CalView) || 'week';
  });
  const [colors, setColors] = useState<typeof DEFAULT_COLORS>(DEFAULT_COLORS);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [popup, setPopup] = useState<CellPopup | null>(null);
  const [zoomMode, setZoomMode] = useState<'overview' | 'detail'>(() => {
    if (typeof window === 'undefined') return 'overview';
    return (localStorage.getItem('life_calendar_zoom') as 'overview' | 'detail') || 'overview';
  });
  const [windowSize, setWindowSize] = useState({ w: 1280, h: 720 });

  useEffect(() => { if (!user) router.replace('/login'); }, [user, router]);

  // Load personal settings from DB
  useEffect(() => {
    if (!user) return;
    userSettingsFetch<{ lifeCalendar: { birthYear: number; birthMonth: number; birthDay: number; expectancy: number; colors: Partial<typeof DEFAULT_COLORS> } }>('/user/settings')
      .then(s => {
        setBirthYear(s.lifeCalendar.birthYear ?? 1990);
        setBirthMonth(s.lifeCalendar.birthMonth ?? 0);
        setBirthDay(s.lifeCalendar.birthDay ?? 1);
        setLifeExpectancy(s.lifeCalendar.expectancy ?? LIFE_EXPECTANCY_DEFAULT);
        if (s.lifeCalendar.colors && Object.keys(s.lifeCalendar.colors).length > 0) {
          setColors(prev => ({ ...prev, ...s.lifeCalendar.colors }));
        }
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    setTasks([]);
    if (!currentWorkspace?.id) return;
    setLoading(true);
    api.tasks.list(currentWorkspace.id, { limit: '500', page: '1' })
      .then(t => setTasks(t))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [currentWorkspace?.id]);

  useEffect(() => {
    localStorage.setItem('life_calendar_view', calView);
  }, [calView]);

  useEffect(() => {
    localStorage.setItem('life_calendar_zoom', zoomMode);
  }, [zoomMode]);

  useEffect(() => {
    const update = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const birthDate = useMemo(() => {
    const d = new Date(birthYear, birthMonth, birthDay);
    d.setHours(0, 0, 0, 0);
    return d;
  }, [birthYear, birthMonth, birthDay]);

  const totalWeeks = lifeExpectancy * WEEKS_PER_YEAR;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const msUntilMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
    const t = setTimeout(() => setNow(new Date()), msUntilMidnight + 1000);
    return () => clearTimeout(t);
  }, [now]);
  const currentWeekIndex = useMemo(() => weekIndexForDate(birthDate, now), [birthDate, now]);
  const currentMonthIndex = useMemo(
    () => (now.getFullYear() - birthDate.getFullYear()) * 12 + (now.getMonth() - birthDate.getMonth()),
    [birthDate, now]
  );
  const currentYearIndex = useMemo(
    () => now.getFullYear() - birthDate.getFullYear(),
    [birthDate, now]
  );

  const tasksByWeek = useMemo<Map<number, Task[]>>(() => {
    const map = new Map<number, Task[]>();
    for (const task of tasks) {
      const added = new Set<number>();
      for (const d of getTaskDates(task)) {
        const wi = weekIndexForDate(birthDate, d);
        if (wi >= 0 && wi < totalWeeks && !added.has(wi)) {
          added.add(wi);
          const arr = map.get(wi) ?? []; arr.push(task); map.set(wi, arr);
        }
      }
    }
    return map;
  }, [tasks, birthDate, totalWeeks]);

  const tasksByMonth = useMemo<Map<number, Task[]>>(() => {
    const map = new Map<number, Task[]>();
    const by = birthDate.getFullYear(), bm = birthDate.getMonth();
    for (const task of tasks) {
      const added = new Set<number>();
      for (const d of getTaskDates(task)) {
        const mi = (d.getFullYear() - by) * 12 + (d.getMonth() - bm);
        if (mi >= 0 && mi < lifeExpectancy * 12 && !added.has(mi)) {
          added.add(mi);
          const arr = map.get(mi) ?? []; arr.push(task); map.set(mi, arr);
        }
      }
    }
    return map;
  }, [tasks, birthDate, lifeExpectancy]);

  const tasksByYear = useMemo<Map<number, Task[]>>(() => {
    const map = new Map<number, Task[]>();
    const by = birthDate.getFullYear();
    for (const task of tasks) {
      const added = new Set<number>();
      for (const d of getTaskDates(task)) {
        const yi = d.getFullYear() - by;
        if (yi >= 0 && yi < lifeExpectancy && !added.has(yi)) {
          added.add(yi);
          const arr = map.get(yi) ?? []; arr.push(task); map.set(yi, arr);
        }
      }
    }
    return map;
  }, [tasks, birthDate, lifeExpectancy]);

  const isMobile = windowSize.w < 640;

  // Year view is always overview — no detail/zoom-in mode
  const effectiveZoomMode = calView === 'year' ? 'overview' : zoomMode;

  // Responsive label widths: hide or shrink labels on mobile overview
  const labelW = useMemo(() => {
    if (effectiveZoomMode === 'overview' && isMobile) {
      if (calView === 'week') return 0;  // hide labels on mobile week overview
      if (calView === 'month') return 20;
      return 36;
    }
    if (calView === 'week') return 34;
    if (calView === 'month') return 42;
    return 64;
  }, [effectiveZoomMode, isMobile, calView]);

  // Dynamic cell size: overview = fits entire viewport, detail = fixed 11/22/32px
  const { cellSize, gapPx } = useMemo(() => {
    if (effectiveZoomMode === 'detail') {
      if (calView === 'week') return { cellSize: 11, gapPx: 2 };
      if (calView === 'month') return { cellSize: 22, gapPx: 3 };
      return { cellSize: 32, gapPx: 6 };
    }
    // Overview: compute max cell size that fits all rows + cols in viewport
    const HEADER_H = isMobile ? 48 + 12 : 56 + 16;
    const LEGEND_H = isMobile ? 0 : 30; // hide legend on mobile overview
    const BOTTOM_PAD = 8;
    const availH = windowSize.h - HEADER_H - LEGEND_H - BOTTOM_PAD;
    const sidePad = isMobile ? 16 : 48;
    const availW = windowSize.w - labelW - sidePad;
    let rows: number, cols: number, gap: number;
    if (calView === 'week') { rows = lifeExpectancy; cols = WEEKS_PER_YEAR; gap = 1; }
    else if (calView === 'month') { rows = lifeExpectancy; cols = 12; gap = 1; }
    else { rows = Math.ceil(lifeExpectancy / 10); cols = 10; gap = isMobile ? 2 : 4; }
    // Year view always shows a "+0..+9" column header row — deduct its height
    const yearHeaderH = calView === 'year' ? (isMobile ? 14 : 18) : 0;
    const ch = (availH - yearHeaderH - (rows - 1) * gap) / rows;
    const cw = (availW - (cols - 1) * gap) / cols;
    return { cellSize: Math.max(2, Math.floor(Math.min(ch, cw))), gapPx: gap };
  }, [effectiveZoomMode, calView, lifeExpectancy, windowSize, isMobile, labelW]);

  const saveSettings = useCallback(async () => {
    try {
      await userSettingsFetch('/user/settings', {
        method: 'PUT',
        body: JSON.stringify({ lifeCalendar: { birthYear, birthMonth, birthDay, expectancy: lifeExpectancy, colors } }),
      });
    } catch { /* non-fatal — settings saved locally via calView/zoomMode still */ }
    setSettingsOpen(false);
  }, [birthYear, birthMonth, birthDay, lifeExpectancy, colors]);

  function getDotStyle(isPast: boolean, isCurrent: boolean, hasTask: boolean) {
    if (isCurrent) return { background: colors.current, border: `1.5px solid ${colors.current}` };
    if (hasTask && isPast) return { background: colors.task, border: `1px solid ${colors.task}` };
    if (hasTask) return { background: hexWithOpacity(colors.task, 0.45), border: `1px solid ${colors.task}` };
    if (isPast) return { background: colors.past, border: 'none' };
    return { background: hexWithOpacity(colors.future, 0.22), border: 'none' };
  }

  function openCellPopup(e: React.MouseEvent, label: string, sublabel: string, cellTasks: Task[]) {
    e.stopPropagation();
    if (isMobile) {
      // Mobile: bottom sheet — no need for x/y positioning
      setPopup({ label, sublabel, tasks: cellTasks, x: 0, y: 0 });
      return;
    }
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    const pw = 320, ph = 340;
    let x = rect.right + 8, y = rect.top - 8;
    if (x + pw > window.innerWidth - 16) x = rect.left - pw - 8;
    if (y + ph > window.innerHeight - 16) y = window.innerHeight - ph - 16;
    if (y < 8) y = 8;
    setPopup({ label, sublabel, tasks: cellTasks, x, y });
  }

  if (!user) return null;

  const weeksLived = Math.min(Math.max(currentWeekIndex, 0), totalWeeks);
  const totalMonths = lifeExpectancy * 12;
  const totalYears = lifeExpectancy;
  const monthsLived = Math.min(Math.max(currentMonthIndex, 0), totalMonths);
  const yearsLivedCount = Math.min(Math.max(currentYearIndex, 0), totalYears);
  const yearsLived = (weeksLived / WEEKS_PER_YEAR).toFixed(1);

  const statLived = calView === 'week' ? weeksLived : calView === 'month' ? monthsLived : yearsLivedCount;
  const statTotal = calView === 'week' ? totalWeeks : calView === 'month' ? totalMonths : totalYears;
  const statUnit = calView === 'week' ? 'weeks' : calView === 'month' ? 'months' : 'years';

  // Month column headers start from birth month
  const monthHeaders = Array.from({ length: 12 }, (_, i) =>
    MONTH_SHORT[(birthDate.getMonth() + i) % 12]
  );

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
      onClick={() => setPopup(null)}
    >
      {/* Header */}
      <div
        className="fixed-header-full fixed top-0 left-0 right-0 z-40 relative flex items-center gap-2 sm:gap-3 px-2 sm:px-6 shrink-0 border-b border-[var(--border-color)]"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)', height: isMobile ? 48 : 56 }}
      >
        <NavWordmark />
        <button
          type="button"
          onClick={() => router.back()}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition-colors shrink-0"
        >
          <ChevronLeft size={18} style={{ color: 'var(--text-secondary)' }} />
        </button>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <Calendar size={isMobile ? 16 : 18} style={{ color: 'var(--primary)' }} />
          <h1 className="text-[13px] sm:text-[15px] font-semibold tracking-tight hidden sm:block">Life Calendar</h1>
        </div>

        {/* View switcher */}
        <div
          className="flex items-center rounded-lg overflow-hidden border border-[var(--border-color)] shrink-0"
          style={{ background: 'var(--sidebar-hover)' }}
        >
          {(['week', 'month', 'year'] as CalView[]).map(v => (
            <button
              key={v}
              type="button"
              onClick={() => setCalView(v)}
              className="px-2 sm:px-3 py-1 text-[10px] sm:text-[11px] font-semibold capitalize transition-colors"
              style={{
                background: calView === v ? 'var(--primary)' : 'transparent',
                color: calView === v ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {v}
            </button>
          ))}
        </div>

        <div className="flex-1 min-w-0" />
        <div className="hidden lg:flex items-center gap-4 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
          <span><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{statLived.toLocaleString()}</span> {statUnit} lived</span>
          <span><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{(statTotal - statLived).toLocaleString()}</span> remaining</span>
          <span><span className="font-semibold" style={{ color: 'var(--primary)' }}>{yearsLived}</span> years old</span>
        </div>
        {/* Zoom toggle — hidden for year view (always overview) */}
        {calView !== 'year' && (
        <button
          type="button"
          onClick={() => setZoomMode(m => m === 'overview' ? 'detail' : 'overview')}
          className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium hover:bg-[var(--bg-hover)] border border-[var(--border-color)] transition shrink-0"
          style={{ color: zoomMode === 'overview' ? 'var(--primary)' : 'var(--text-secondary)', borderColor: zoomMode === 'overview' ? 'var(--primary)' : undefined }}
          title={zoomMode === 'overview' ? 'Zoom in – scrollable detail view' : 'Overview – full life in one screen'}
        >
          {zoomMode === 'overview' ? <ZoomIn size={isMobile ? 12 : 13} /> : <ZoomOut size={isMobile ? 12 : 13} />}
          <span className="hidden sm:inline">{zoomMode === 'overview' ? 'Zoom in' : 'Overview'}</span>
        </button>
        )}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setSettingsOpen(true); }}
          className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium hover:bg-[var(--bg-hover)] border border-[var(--border-color)] transition shrink-0"
          style={{ color: 'var(--text-secondary)' }}
        >
          {isMobile ? <span style={{ fontSize: 14 }}>⚙</span> : 'Settings'}
        </button>
      </div>

      {/* Main */}
      <div
        className={`flex-1 px-2 sm:px-6 ${effectiveZoomMode === 'overview' ? 'overflow-hidden' : 'overflow-auto'}`}
        style={{ paddingTop: isMobile ? 48 : 56 }}
      >
        {/* Legend — hidden on mobile overview to save space */}
        {!(isMobile && effectiveZoomMode === 'overview') && (
          <div className={`flex flex-wrap gap-2 sm:gap-3 ${effectiveZoomMode === 'overview' ? 'mb-2' : 'mb-4 sm:mb-5'} py-2 text-[10px] sm:text-[11px]`} style={{ color: 'var(--text-secondary)' }}>
            <LegendDot color={colors.past} label="Past" />
            <LegendDot color={colors.current} label={`Current ${calView}`} />
            <LegendDot color={hexWithOpacity(colors.future, 0.22)} label="Future" />
            <LegendDot color={colors.task} label="Has tasks" />
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-24 text-sm" style={{ color: 'var(--text-secondary)' }}>
            Loading tasks…
          </div>
        ) : calView === 'week' ? (
          /* ── WEEK VIEW ─────────────────────────────────────────────────── */
          <div className="flex justify-center">
          <div>
            {effectiveZoomMode === 'detail' && (
            <div className="flex items-center mb-1" style={{ gap: `${gapPx}px` }}>
              <div style={{ width: labelW }} />
              {Array.from({ length: WEEKS_PER_YEAR }, (_, w) => (
                <div
                  key={w}
                  className="text-center text-[9px] shrink-0 font-medium"
                  style={{
                    width: cellSize,
                    color: (w + 1) % 4 === 1 ? 'var(--text-tertiary)' : 'transparent',
                    userSelect: 'none',
                  }}
                >
                  {w + 1}
                </div>
              ))}
            </div>
            )}

            {Array.from({ length: lifeExpectancy }, (_, year) => (
              <div key={year} className="flex items-center" style={{ gap: `${gapPx}px`, marginBottom: `${gapPx}px`, height: effectiveZoomMode === 'overview' ? cellSize : undefined }}>
                {labelW > 0 && (
                <div
                  className="shrink-0 text-right overflow-hidden"
                  style={{
                    width: labelW,
                    height: effectiveZoomMode === 'overview' ? cellSize : undefined,
                    lineHeight: '1',
                    paddingRight: isMobile ? 2 : 6,
                    fontSize: effectiveZoomMode === 'overview' ? Math.max(5, Math.min(9, cellSize)) : 9,
                    fontWeight: 500,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    color: year % (zoomMode === 'overview' && cellSize < 8 ? 10 : 5) === 0 ? 'var(--text-secondary)' : 'transparent',
                    userSelect: 'none',
                  }}
                >
                  {year}
                </div>
                )}
                {Array.from({ length: WEEKS_PER_YEAR }, (_, weekOfYear) => {
                  const wi = year * WEEKS_PER_YEAR + weekOfYear;
                  const isPast = wi < currentWeekIndex;
                  const isCurrent = wi === currentWeekIndex;
                  const hasTasks = tasksByWeek.has(wi);
                  const taskCount = tasksByWeek.get(wi)?.length ?? 0;
                  const { background, border } = getDotStyle(isPast, isCurrent, hasTasks);
                  return (
                    <button
                      key={wi}
                      type="button"
                      onClick={(e) => {
                        const weekStart = dateForWeekIndex(birthDate, wi);
                        const weekEnd = new Date(weekStart);
                        weekEnd.setDate(weekEnd.getDate() + 6);
                        openCellPopup(
                          e,
                          `${formatDate(weekStart)} – ${formatDate(weekEnd)}`,
                          `Week ${(wi % WEEKS_PER_YEAR) + 1} · Age ${year} · ${birthYear + year}`,
                          tasksByWeek.get(wi) ?? []
                        );
                      }}
                      title={`Age ${year}, week ${weekOfYear + 1}${hasTasks ? ` · ${taskCount} task${taskCount !== 1 ? 's' : ''}` : ''}`}
                      className={`shrink-0 focus:outline-none ${effectiveZoomMode === 'detail' ? 'transition-transform hover:scale-150 hover:z-10' : 'hover:opacity-75'}`}
                      style={{
                        width: cellSize,
                        height: cellSize,
                        background,
                        border,
                        borderRadius: cellSize <= 3 ? 0.5 : cellSize <= 8 ? 1.5 : 3,
                        position: 'relative',
                        flexShrink: 0,
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>          </div>        ) : calView === 'month' ? (
          /* ── MONTH VIEW ────────────────────────────────────────────────── */
          <div className="flex justify-center">
          <div>
            {effectiveZoomMode === 'detail' && (
            <div className="flex items-center mb-1.5" style={{ gap: `${gapPx}px` }}>
              <div style={{ width: labelW }} />
              {monthHeaders.map((m, i) => (
                <div
                  key={i}
                  className="text-center font-medium shrink-0 overflow-hidden"
                  style={{
                    width: cellSize,
                    fontSize: Math.max(6, Math.min(10, cellSize - 2)),
                    color: 'var(--text-tertiary)',
                    userSelect: 'none',
                  }}
                >
                  {m}
                </div>
              ))}
            </div>
            )}

            {Array.from({ length: lifeExpectancy }, (_, year) => (
              <div key={year} className="flex items-center" style={{ gap: `${gapPx}px`, marginBottom: `${gapPx}px`, height: effectiveZoomMode === 'overview' ? cellSize : undefined }}>
                <div
                  className="shrink-0 text-right overflow-hidden"
                  style={{
                    width: labelW,
                    height: effectiveZoomMode === 'overview' ? cellSize : undefined,
                    lineHeight: '1',
                    paddingRight: isMobile ? 2 : 8,
                    fontSize: effectiveZoomMode === 'overview' ? Math.max(5, Math.min(10, cellSize)) : 10,
                    fontWeight: 500,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    color: year % (zoomMode === 'overview' && cellSize < 10 ? 10 : 5) === 0 ? 'var(--text-secondary)' : 'transparent',
                    userSelect: 'none',
                  }}
                >
                  {year}
                </div>
                {Array.from({ length: 12 }, (_, m) => {
                  const mi = year * 12 + m;
                  const isPast = mi < currentMonthIndex;
                  const isCurrent = mi === currentMonthIndex;
                  const hasTasks = tasksByMonth.has(mi);
                  const taskCount = tasksByMonth.get(mi)?.length ?? 0;
                  const absMonth = (birthDate.getMonth() + mi) % 12;
                  const absYear = birthDate.getFullYear() + Math.floor((birthDate.getMonth() + mi) / 12);
                  const { background, border } = getDotStyle(isPast, isCurrent, hasTasks);
                  return (
                    <button
                      key={mi}
                      type="button"
                      onClick={(e) =>
                        openCellPopup(
                          e,
                          `${MONTH_SHORT[absMonth]} ${absYear}`,
                          `Age ${year} · Month ${(mi % 12) + 1} of life year ${year + 1}`,
                          tasksByMonth.get(mi) ?? []
                        )
                      }
                      title={`${MONTH_SHORT[absMonth]} ${absYear} (age ${year})${hasTasks ? ` · ${taskCount} task${taskCount !== 1 ? 's' : ''}` : ''}`}
                      className={`shrink-0 focus:outline-none ${effectiveZoomMode === 'detail' ? 'transition-transform hover:scale-125 hover:z-10' : 'hover:opacity-75'}`}
                      style={{
                        width: cellSize,
                        height: cellSize,
                        background,
                        border,
                        borderRadius: cellSize <= 4 ? 1 : cellSize <= 10 ? 2 : 4,
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>          </div>        ) : (
          /* ── YEAR VIEW ─────────────────────────────────────────────────── */
          <div className="flex justify-center">
          <div>
            <div className="flex items-center" style={{ gap: `${gapPx}px`, marginBottom: `${gapPx}px` }}>
              <div style={{ width: labelW }} />
              {Array.from({ length: 10 }, (_, i) => (
                <div
                  key={i}
                  className="text-center font-medium shrink-0"
                  style={{ width: cellSize, fontSize: isMobile ? 8 : 10, color: 'var(--text-tertiary)', userSelect: 'none' }}
                >
                  +{i}
                </div>
              ))}
            </div>

            {Array.from({ length: Math.ceil(lifeExpectancy / 10) }, (_, decade) => (
              <div key={decade} className="flex items-center" style={{ gap: `${gapPx}px`, marginBottom: `${gapPx}px`, height: cellSize }}>
                <div
                  className="font-semibold shrink-0 text-right overflow-hidden"
                  style={{
                    width: labelW,
                    height: cellSize,
                    lineHeight: '1',
                    paddingRight: isMobile ? 4 : 8,
                    fontSize: isMobile ? 9 : 11,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    color: 'var(--text-secondary)',
                    userSelect: 'none',
                  }}
                >
                  {isMobile ? `${decade * 10}` : `Age ${decade * 10}`}
                </div>
                {Array.from({ length: 10 }, (_, col) => {
                  const yi = decade * 10 + col;
                  if (yi >= lifeExpectancy) return <div key={col} style={{ width: cellSize, height: cellSize }} />;
                  const isPast = yi < currentYearIndex;
                  const isCurrent = yi === currentYearIndex;
                  const hasTasks = tasksByYear.has(yi);
                  const taskCount = tasksByYear.get(yi)?.length ?? 0;
                  const calYear = birthDate.getFullYear() + yi;
                  const { background, border } = getDotStyle(isPast, isCurrent, hasTasks);
                  return (
                    <button
                      key={yi}
                      type="button"
                      onClick={(e) =>
                        openCellPopup(
                          e,
                          `${calYear}`,
                          `Age ${yi}–${yi + 1}`,
                          tasksByYear.get(yi) ?? []
                        )
                      }
                      title={`${calYear} (age ${yi})${hasTasks ? ` · ${taskCount} task${taskCount !== 1 ? 's' : ''}` : ''}`}
                      className={`shrink-0 focus:outline-none flex flex-col items-center justify-center ${effectiveZoomMode === 'detail' ? 'rounded-lg transition-transform hover:scale-110 hover:z-10' : 'hover:opacity-75'}`}
                      style={{
                        width: cellSize,
                        height: cellSize,
                        background,
                        border,
                        borderRadius: cellSize <= 8 ? 2 : effectiveZoomMode === 'detail' ? 8 : 4,
                      }}
                    >
                      {cellSize >= 20 && (
                        <>
                          <span style={{ fontSize: Math.max(7, Math.floor(cellSize * 0.22)), fontWeight: 700, color: isPast || isCurrent ? 'rgba(255,255,255,0.85)' : hexWithOpacity(colors.future, 0.6), lineHeight: 1 }}>
                            {calYear}
                          </span>
                          <span style={{ fontSize: Math.max(6, Math.floor(cellSize * 0.18)), color: isPast || isCurrent ? 'rgba(255,255,255,0.5)' : hexWithOpacity(colors.future, 0.35), lineHeight: 1, marginTop: 1 }}>
                            {yi}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          </div>
        )}

        {/* Stats strip — detail mode only, not shown for year view */}
        {effectiveZoomMode === 'detail' && (
          <div className="mt-8 flex flex-wrap gap-6 text-[13px] border-t border-[var(--border-color)] pt-5">
            <Stat label="Total weeks" value={totalWeeks.toLocaleString()} />
            <Stat label="Weeks lived" value={weeksLived.toLocaleString()} />
            <Stat label="Weeks remaining" value={(totalWeeks - weeksLived).toLocaleString()} />
            <Stat label="% of life lived" value={`${Math.min(100, (weeksLived / totalWeeks) * 100).toFixed(1)}%`} />
            <Stat
              label={`${calView === 'week' ? 'Weeks' : calView === 'month' ? 'Months' : 'Years'} with tasks`}
              value={(calView === 'week' ? tasksByWeek : calView === 'month' ? tasksByMonth : tasksByYear).size.toLocaleString()}
            />
          </div>
        )}
      </div>

      {/* ── Cell popup / bottom sheet ───────────────────────────────────────── */}
      {popup && (
        <>
        {/* Overlay for mobile bottom sheet */}
        {isMobile && (
          <div
            className="fixed inset-0 z-[499]"
            style={{ background: 'rgba(0,0,0,0.35)' }}
            onClick={() => setPopup(null)}
          />
        )}
        <div
          role="dialog"
          aria-modal="true"
          className={`fixed z-[500] shadow-2xl border border-[var(--border-color)] flex flex-col overflow-hidden ${
            isMobile
              ? 'left-0 right-0 bottom-0 rounded-t-2xl'
              : 'rounded-2xl'
          }`}
          style={{
            ...(isMobile
              ? { maxHeight: '55vh' }
              : { width: 320, maxHeight: 420, top: popup.y, left: popup.x }
            ),
            background: 'var(--dropdown-bg)',
            backdropFilter: 'var(--vibrancy)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Drag handle for mobile */}
          {isMobile && (
            <div className="flex justify-center pt-2 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full" style={{ background: 'var(--text-tertiary)', opacity: 0.4 }} />
            </div>
          )}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)] shrink-0">
            <div>
              <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {popup.label}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                {popup.sublabel}
              </div>
            </div>
            <button
              type="button"
              className="p-1 rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
              onClick={() => setPopup(null)}
            >
              <X size={14} style={{ color: 'var(--text-tertiary)' }} />
            </button>
          </div>

          <div className="overflow-y-auto flex-1">
            {popup.tasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 gap-2">
                <Calendar size={24} style={{ color: 'var(--text-tertiary)' }} />
                <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No tasks this period</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-color)]">
                {popup.tasks.map(task => (
                  <button
                    key={task.id}
                    type="button"
                    className="w-full flex items-start gap-2.5 px-4 py-3 text-left hover:bg-[var(--bg-hover)] transition-colors"
                    onClick={() => {
                      setPopup(null);
                      const base = getWorkspaceUrl(currentWorkspace) || '/workspaces';
                      const url = base.includes('?') ? `${base}&task=${encodeURIComponent(task.id)}` : `${base}?task=${encodeURIComponent(task.id)}`;
                      router.push(url);
                    }}
                  >
                    <div className="mt-0.5 shrink-0">
                      <StatusIcon status={task.status} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-[12px] font-medium truncate"
                        style={{
                          color: 'var(--text-primary)',
                          textDecoration: task.status?.toLowerCase().includes('done') ? 'line-through' : 'none',
                          opacity: task.status?.toLowerCase().includes('done') ? 0.6 : 1,
                        }}
                      >
                        {task.title}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        {task.priority && (
                          <span
                            className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full"
                            style={{
                              background: task.priority === 'Important'
                                ? 'color-mix(in srgb, var(--danger) 12%, transparent)'
                                : task.priority === 'Low'
                                ? 'color-mix(in srgb, var(--text-tertiary) 12%, transparent)'
                                : 'color-mix(in srgb, var(--primary) 12%, transparent)',
                              color: task.priority === 'Important' ? 'var(--danger)' : task.priority === 'Low' ? 'var(--text-tertiary)' : 'var(--primary)',
                            }}
                          >
                            {task.priority}
                          </span>
                        )}
                        {task.estimate_deadline && (
                          <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                            Due {task.estimate_deadline}
                          </span>
                        )}
                        {task.status && (
                          <span className="text-[10px]" style={{ color: getStatusColor(task.status) }}>
                            {task.status}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {popup.tasks.length > 0 && (
            <div className={`px-4 ${isMobile ? 'py-3 pb-[max(12px,env(safe-area-inset-bottom))]' : 'py-2'} border-t border-[var(--border-color)] shrink-0`}>
              <button
                type="button"
                className="text-[11px] font-medium hover:underline"
                style={{ color: 'var(--primary)' }}
                onClick={() => { setPopup(null); router.push(getWorkspaceUrl(currentWorkspace)); }}
              >
                View all tasks →
              </button>
            </div>
          )}
        </div>
        </>
      )}

      {/* ── Settings modal ──────────────────────────────────────────────────── */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-[600] overflow-y-auto overscroll-contain fade-in"
          style={{ background: 'var(--modal-overlay)' }}
          onClick={() => setSettingsOpen(false)}
        >
          <div className="flex min-h-full items-center justify-center px-4 py-6">
            <div
              role="dialog"
              aria-modal="true"
              className="w-full max-w-[min(420px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong flex flex-col border border-[var(--border-color)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-color)] px-5 py-4 shrink-0">
                <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Life Calendar Settings
                </h2>
                <button
                  type="button"
                  className="rounded-lg p-1.5 hover:bg-[var(--bg-hover)] transition-colors"
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={15} style={{ color: 'var(--text-tertiary)' }} />
                </button>
              </div>

              <div className="p-5 space-y-5 overflow-y-auto">
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Your settings are synced to your account and available across devices.
                </p>

                {/* Birth date */}
                <div>
                  <label className="block text-xs font-semibold mb-2.5" style={{ color: 'var(--text-secondary)' }}>
                    Birth Date
                  </label>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-tertiary)' }}>Year</label>
                      <input
                        type="number" min={1900} max={2020}
                        className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        value={birthYear}
                        onChange={e => setBirthYear(+e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-tertiary)' }}>Month (1–12)</label>
                      <input
                        type="number" min={1} max={12}
                        className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        value={birthMonth + 1}
                        onChange={e => setBirthMonth(+e.target.value - 1)}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-tertiary)' }}>Day</label>
                      <input
                        type="number" min={1} max={31}
                        className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        value={birthDay}
                        onChange={e => setBirthDay(+e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Life expectancy */}
                <div>
                  <label className="block text-xs font-semibold mb-2.5" style={{ color: 'var(--text-secondary)' }}>
                    Life expectancy (years)
                  </label>
                  <input
                    type="number" min={40} max={120}
                    className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    value={lifeExpectancy}
                    onChange={e => setLifeExpectancy(+e.target.value)}
                  />
                </div>

                {/* Color customization */}
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      Calendar Colors
                    </label>
                    <button
                      type="button"
                      className="text-[11px] hover:underline"
                      style={{ color: 'var(--text-tertiary)' }}
                      onClick={() => setColors(DEFAULT_COLORS)}
                    >
                      Reset defaults
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {([
                      { key: 'past',    label: 'Lived' },
                      { key: 'current', label: 'Current' },
                      { key: 'future',  label: 'Future' },
                      { key: 'task',    label: 'Has tasks' },
                    ] as const).map(({ key, label }) => (
                      <label
                        key={key}
                        className="flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer hover:bg-[var(--bg-hover)] transition-colors"
                        style={{ borderColor: 'var(--border-color)' }}
                      >
                        <div
                          className="w-7 h-7 rounded-lg shrink-0 border overflow-hidden"
                          style={{ background: colors[key], borderColor: 'var(--border-color)' }}
                        >
                          <input
                            type="color"
                            value={colors[key]}
                            onChange={e => setColors(c => ({ ...c, [key]: e.target.value }))}
                            className="w-full h-full cursor-pointer opacity-0"
                            style={{ transform: 'scale(2)' }}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>{label}</div>
                          <div className="text-[10px] font-mono" style={{ color: 'var(--text-tertiary)' }}>{colors[key]}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 px-5 py-4 border-t border-[var(--border-color)] shrink-0">
                <button
                  type="button"
                  className="px-4 py-2 text-sm rounded-lg hover:bg-[var(--bg-hover)] transition"
                  style={{ color: 'var(--text-primary)' }}
                  onClick={() => setSettingsOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="px-4 py-2 text-sm rounded-lg font-medium text-white transition"
                  style={{ background: 'var(--primary)' }}
                  onClick={saveSettings}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────
function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-3 h-3 rounded-[2px] shrink-0" style={{ background: color }} />
      <span>{label}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{label}</span>
      <span className="text-[16px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{value}</span>
    </div>
  );
}
