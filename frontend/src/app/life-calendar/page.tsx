'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Task } from '@/types';
import { X, ChevronLeft, Calendar, CheckCircle2, Clock, AlertCircle, Circle } from 'lucide-react';

// ── Config ──────────────────────────────────────────────────────────────────
const LIFE_EXPECTANCY = 90; // years
const WEEKS_PER_YEAR = 52;
const TOTAL_WEEKS = LIFE_EXPECTANCY * WEEKS_PER_YEAR;

// ── Helpers ─────────────────────────────────────────────────────────────────
function getBirthYear(): number {
  if (typeof window === 'undefined') return 1990;
  const saved = localStorage.getItem('life_calendar_birth_year');
  if (saved) return parseInt(saved, 10);
  return 1990;
}

function getWeekStart(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay(); // 0=Sun
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

function getWeekEnd(date: Date): Date {
  const start = getWeekStart(date);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return end;
}

function parseTaskDate(d: string): Date | null {
  if (!d) return null;
  // DD/MM/YYYY
  const ddmm = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmm) return new Date(+ddmm[3], +ddmm[2] - 1, +ddmm[1]);
  const iso = new Date(d);
  if (!isNaN(iso.getTime())) return iso;
  return null;
}

/** Return the week-index (0-based) from birth date for a given date */
function weekIndexForDate(birthDate: Date, targetDate: Date): number {
  const msPerWeek = 7 * 24 * 60 * 60 * 1000;
  return Math.floor((targetDate.getTime() - birthDate.getTime()) / msPerWeek);
}

/** Return the Date for the start of week at index */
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

// ── Types ────────────────────────────────────────────────────────────────────
interface WeekPopup {
  weekIndex: number;
  weekStart: Date;
  weekEnd: Date;
  tasks: Task[];
  x: number;
  y: number;
}

// ── Component ────────────────────────────────────────────────────────────────
export default function LifeCalendarPage() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const router = useRouter();

  const [birthYear, setBirthYear] = useState<number>(getBirthYear);
  const [birthMonth, setBirthMonth] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    return parseInt(localStorage.getItem('life_calendar_birth_month') || '0', 10);
  });
  const [birthDay, setBirthDay] = useState<number>(() => {
    if (typeof window === 'undefined') return 1;
    return parseInt(localStorage.getItem('life_calendar_birth_day') || '1', 10);
  });
  const [lifeExpectancy, setLifeExpectancy] = useState<number>(() => {
    if (typeof window === 'undefined') return LIFE_EXPECTANCY;
    return parseInt(localStorage.getItem('life_calendar_expectancy') || String(LIFE_EXPECTANCY), 10);
  });

  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [popup, setPopup] = useState<WeekPopup | null>(null);

  // Redirect to login if needed
  useEffect(() => {
    if (!user) router.replace('/login');
  }, [user, router]);

  // Fetch all tasks
  useEffect(() => {
    if (!currentWorkspace?.id) return;
    setLoading(true);
    api.tasks.list(currentWorkspace.id).then(t => {
      setTasks(t);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [currentWorkspace?.id]);

  // Derived birth date
  const birthDate = useMemo(() => {
    const d = new Date(birthYear, birthMonth, birthDay);
    d.setHours(0, 0, 0, 0);
    return d;
  }, [birthYear, birthMonth, birthDay]);

  const totalWeeks = lifeExpectancy * WEEKS_PER_YEAR;
  const now = new Date();
  const currentWeekIndex = weekIndexForDate(birthDate, now);

  // Map each task to one or more week indexes based on dates present
  const tasksByWeek = useMemo<Map<number, Task[]>>(() => {
    const map = new Map<number, Task[]>();
    for (const task of tasks) {
      const dates: Date[] = [];
      if (task.created_at) {
        const d = parseTaskDate(task.created_at);
        if (d) dates.push(d);
      }
      if (task.estimate_deadline) {
        const d = parseTaskDate(task.estimate_deadline);
        if (d) dates.push(d);
      }
      if (task.start_date) {
        const d = parseTaskDate(task.start_date);
        if (d) dates.push(d);
      }
      if (task.end_date) {
        const d = parseTaskDate(task.end_date);
        if (d) dates.push(d);
      }
      const weeksAdded = new Set<number>();
      for (const d of dates) {
        const wi = weekIndexForDate(birthDate, d);
        if (wi >= 0 && wi < totalWeeks && !weeksAdded.has(wi)) {
          weeksAdded.add(wi);
          const arr = map.get(wi) ?? [];
          arr.push(task);
          map.set(wi, arr);
        }
      }
    }
    return map;
  }, [tasks, birthDate, totalWeeks]);

  const saveSettings = useCallback(() => {
    localStorage.setItem('life_calendar_birth_year', String(birthYear));
    localStorage.setItem('life_calendar_birth_month', String(birthMonth));
    localStorage.setItem('life_calendar_birth_day', String(birthDay));
    localStorage.setItem('life_calendar_expectancy', String(lifeExpectancy));
    setSettingsOpen(false);
  }, [birthYear, birthMonth, birthDay, lifeExpectancy]);

  const handleDotClick = useCallback((e: React.MouseEvent, weekIndex: number) => {
    e.stopPropagation();
    const weekStart = dateForWeekIndex(birthDate, weekIndex);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);
    const weekTasks = tasksByWeek.get(weekIndex) ?? [];
    const rect = (e.target as HTMLElement).getBoundingClientRect();

    // Smart positioning
    const popupW = 320;
    const popupH = 340;
    let x = rect.right + 8;
    let y = rect.top - 8;
    if (x + popupW > window.innerWidth - 16) x = rect.left - popupW - 8;
    if (y + popupH > window.innerHeight - 16) y = window.innerHeight - popupH - 16;
    if (y < 8) y = 8;

    setPopup({ weekIndex, weekStart, weekEnd, tasks: weekTasks, x, y });
  }, [birthDate, tasksByWeek]);

  if (!user) return null;

  const weeksLived = Math.min(Math.max(currentWeekIndex, 0), totalWeeks);
  const yearsLived = (weeksLived / WEEKS_PER_YEAR).toFixed(1);

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
      onClick={() => setPopup(null)}
    >
      {/* Header */}
      <div
        className="fixed top-0 left-0 right-0 z-40 flex items-center gap-3 px-4 sm:px-6 h-14 shrink-0 border-b border-[var(--border-color)]"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)' }}
      >
        <button
          type="button"
          onClick={() => router.back()}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
        >
          <ChevronLeft size={18} style={{ color: 'var(--text-secondary)' }} />
        </button>
        <div className="flex items-center gap-2">
          <Calendar size={18} style={{ color: 'var(--primary)' }} />
          <h1 className="text-[15px] font-semibold tracking-tight">Life Calendar</h1>
        </div>
        <div className="flex-1" />
        <div className="hidden sm:flex items-center gap-4 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
          <span><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{weeksLived.toLocaleString()}</span> weeks lived</span>
          <span><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{(totalWeeks - weeksLived).toLocaleString()}</span> weeks remaining</span>
          <span><span className="font-semibold" style={{ color: 'var(--primary)' }}>{yearsLived}</span> years old</span>
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setSettingsOpen(true); }}
          className="ml-3 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-hover)] border border-[var(--border-color)] transition"
          style={{ color: 'var(--text-secondary)' }}
        >
          Settings
        </button>
      </div>

      {/* Main */}
      <div className="flex-1 pt-14 px-4 sm:px-6 py-6 overflow-auto">
        {/* Legend */}
        <div className="flex flex-wrap gap-4 mb-5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <LegendItem color="var(--primary)" label="Past" />
          <LegendItem color="var(--success)" label="Current week" />
          <LegendItem color="var(--text-tertiary)" opacity="0.25" label="Future" />
          <LegendItem color="var(--warning)" label="Has tasks" />
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-24 text-sm" style={{ color: 'var(--text-secondary)' }}>
            Loading tasks…
          </div>
        ) : (
          <div>
            {/* Week-of-year column headers (W1 … W52) */}
            <div className="flex items-center mb-1" style={{ gap: '2px' }}>
              {/* space for year label */}
              <div style={{ width: 36 }} />
              {Array.from({ length: WEEKS_PER_YEAR }, (_, w) => (
                <div
                  key={w}
                  className="text-center text-[9px] shrink-0 font-medium"
                  style={{
                    width: 11,
                    color: (w + 1) % 4 === 1 ? 'var(--text-tertiary)' : 'transparent',
                    userSelect: 'none',
                  }}
                >
                  {w + 1}
                </div>
              ))}
            </div>

            {/* Grid: each row = 1 year of life, each dot = 1 week within that year */}
            {Array.from({ length: lifeExpectancy }, (_, year) => (
              <div key={year} className="flex items-center" style={{ gap: '2px', marginBottom: '2px' }}>
                {/* Year label */}
                <div
                  className="text-[9px] font-medium shrink-0 text-right pr-1.5"
                  style={{
                    width: 34,
                    color: year % 5 === 0 ? 'var(--text-secondary)' : 'transparent',
                    userSelect: 'none',
                  }}
                >
                  {year}
                </div>
                {/* 52 week-dots */}
                {Array.from({ length: WEEKS_PER_YEAR }, (_, weekOfYear) => {
                  const wi = year * WEEKS_PER_YEAR + weekOfYear;
                  const isPast = wi < currentWeekIndex;
                  const isCurrent = wi === currentWeekIndex;
                  const hasTasks = tasksByWeek.has(wi);
                  const taskCount = tasksByWeek.get(wi)?.length ?? 0;

                  let bg: string;
                  let border = 'none';
                  if (isCurrent) {
                    bg = 'var(--success)';
                    border = '1.5px solid var(--success)';
                  } else if (hasTasks && isPast) {
                    bg = 'var(--warning)';
                    border = '1px solid color-mix(in srgb, var(--warning) 60%, transparent)';
                  } else if (hasTasks && !isPast) {
                    bg = 'color-mix(in srgb, var(--warning) 55%, transparent)';
                    border = '1px solid var(--warning)';
                  } else if (isPast) {
                    bg = 'var(--primary)';
                  } else {
                    bg = 'color-mix(in srgb, var(--text-tertiary) 22%, transparent)';
                  }

                  return (
                    <button
                      key={wi}
                      type="button"
                      onClick={(e) => handleDotClick(e, wi)}
                      title={`Year ${year + birthYear} (age ${year}), week ${weekOfYear + 1}${hasTasks ? ` · ${taskCount} task${taskCount !== 1 ? 's' : ''}` : ''}`}
                      className="shrink-0 rounded-[1.5px] transition-transform hover:scale-150 hover:z-10 focus:outline-none"
                      style={{ width: 11, height: 11, background: bg, border, position: 'relative' }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {/* Stats strip */}
        <div className="mt-8 flex flex-wrap gap-6 text-[13px] border-t border-[var(--border-color)] pt-5">
          <Stat label="Total weeks" value={totalWeeks.toLocaleString()} />
          <Stat label="Weeks lived" value={weeksLived.toLocaleString()} />
          <Stat label="Weeks remaining" value={(totalWeeks - weeksLived).toLocaleString()} />
          <Stat label="% of life lived" value={`${Math.min(100, ((weeksLived / totalWeeks) * 100)).toFixed(1)}%`} />
          <Stat label="Weeks with tasks" value={tasksByWeek.size.toLocaleString()} />
        </div>
      </div>

      {/* ── Week popup ─────────────────────────────────────────────────────── */}
      {popup && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed z-[500] rounded-2xl shadow-2xl border border-[var(--border-color)] flex flex-col overflow-hidden"
          style={{
            width: 320,
            maxHeight: 420,
            top: popup.y,
            left: popup.x,
            background: 'var(--dropdown-bg)',
            backdropFilter: 'var(--vibrancy)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Popup header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)] shrink-0">
            <div>
              <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {formatDate(popup.weekStart)} – {formatDate(popup.weekEnd)}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                Week {(popup.weekIndex % WEEKS_PER_YEAR) + 1} of year · Age {Math.floor(popup.weekIndex / WEEKS_PER_YEAR)} · {birthYear + Math.floor(popup.weekIndex / WEEKS_PER_YEAR)}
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

          {/* Task list */}
          <div className="overflow-y-auto flex-1">
            {popup.tasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 gap-2">
                <Calendar size={24} style={{ color: 'var(--text-tertiary)' }} />
                <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No tasks this week</p>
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
                      // Navigate to main page with this task focused
                      router.push(`/?task=${task.id}`);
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
                              background: task.priority === 'Important' ? 'color-mix(in srgb, var(--danger) 12%, transparent)' : task.priority === 'Low' ? 'color-mix(in srgb, var(--text-tertiary) 12%, transparent)' : 'color-mix(in srgb, var(--primary) 12%, transparent)',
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

          {/* Footer link */}
          {popup.tasks.length > 0 && (
            <div className="px-4 py-2 border-t border-[var(--border-color)] shrink-0">
              <button
                type="button"
                className="text-[11px] font-medium hover:underline"
                style={{ color: 'var(--primary)' }}
                onClick={() => { setPopup(null); router.push('/'); }}
              >
                View all tasks →
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Settings modal ─────────────────────────────────────────────────── */}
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
              className="w-full max-w-[min(400px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong flex flex-col border border-[var(--border-color)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-color)] px-5 py-4 shrink-0">
                <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>Life Calendar Settings</h2>
                <button type="button" className="rounded-lg p-1.5 hover:bg-[var(--bg-hover)] transition-colors" onClick={() => setSettingsOpen(false)}>
                  <X size={15} style={{ color: 'var(--text-tertiary)' }} />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Your data stays local — birth date is stored in your browser only.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Birth Year</label>
                    <input
                      type="number"
                      min={1900} max={2020}
                      className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                      value={birthYear}
                      onChange={e => setBirthYear(+e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Month (1-12)</label>
                    <input
                      type="number"
                      min={1} max={12}
                      className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                      value={birthMonth + 1}
                      onChange={e => setBirthMonth(+e.target.value - 1)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Day</label>
                    <input
                      type="number"
                      min={1} max={31}
                      className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                      value={birthDay}
                      onChange={e => setBirthDay(+e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Life expectancy (years)</label>
                  <input
                    type="number"
                    min={40} max={120}
                    className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] bg-transparent"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    value={lifeExpectancy}
                    onChange={e => setLifeExpectancy(+e.target.value)}
                  />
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

function LegendItem({ color, label, opacity }: { color: string; label: string; opacity?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-3 h-3 rounded-[2px] shrink-0" style={{ background: color, opacity: opacity ?? 1 }} />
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
