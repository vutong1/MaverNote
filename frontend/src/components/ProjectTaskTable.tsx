'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Task, ColumnConfig, ColumnDataType, DropdownOption, Reminder, AssignableUser } from '@/types';
import type { LucideIcon } from 'lucide-react';
import { api } from '@/lib/api';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  ClipboardList,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  GripVertical,
  Hash,
  Clock,
  Files,
  Link2,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  Trophy,
  Type,
  Users,
  X,
  Bell,
  CheckSquare,
  Square,
  Link,
  Timer,
  Star,
} from 'lucide-react';

interface ProjectTaskTableProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void | Promise<void>;
  onDeleteTask: (id: string) => void;
  onBulkDeleteTasks?: (ids: string[]) => void;
  columns: ColumnConfig[];
  onColumnsChange: (cols: ColumnConfig[]) => void;
  rowHeight: 'compact' | 'default' | 'comfortable';
  projectNames: string[];
  focusTaskId?: string | null;
  onOpenDetail?: (taskId: string) => void;
  onAddRecordBelow?: (afterTaskId: string) => void;
  onUpdateCustomField?: (taskId: string, customKey: string, value: string) => void;
  onAddRecord?: () => void;
  /** Assignable users for the workspace (used by assignees picker). */
  assignableUsers?: AssignableUser[];
  /** fill: flex-1 scroll (default). content: natural height, horizontal scroll only — for stacked grouped project views. */
  scrollMode?: 'fill' | 'content';
  onAddSubtask?: (parentTaskId: string) => void;
  onReorderTasks?: (orderedIds: string[]) => void;
  workspaceId?: string;
  userId?: string;
  /** Active sort — if provided, column headers show sort indicator and clicking toggles sort */
  sort?: { field: string; direction: 'asc' | 'desc' } | null;
  onSortChange?: (sort: { field: string; direction: 'asc' | 'desc' } | null) => void;
}

type ColContextMenuState = {
  x: number;
  y: number;
  colKey: string;
  colLabel: string;
  isCustom: boolean;
  canDelete: boolean;
} | null;

const PRIORITY_OPTIONS = [
  { value: 'Important', label: 'Important' },
  { value: 'Normal', label: 'Normal' },
  { value: 'Low', label: 'Low' },
] as const;

const STATUS_OPTIONS = [
  { value: 'Todo', label: 'Todo' },
  { value: 'In process', label: 'In Process' },
  { value: 'Stalled', label: 'Stalled' },
  { value: 'Completed', label: 'Completed' },
] as const;

const CAL_DAYS_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function parseTaskDate(dateStr: string): Date | null {
  if (!dateStr?.trim()) return null;
  const parts = dateStr.trim().split('/');
  if (parts.length !== 3) return null;
  const day = Number(parts[0]);
  const month = Number(parts[1]);
  const year = Number(parts[2]);
  if (!day || !month || !year) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

function formatTaskDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fromIsoDate(iso: string): Date | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

function tryParseTypedDate(input: string): Date | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})([/.-](\d{2,4}))?$/);
  if (!match) return null;
  let y = match[4] ? parseInt(match[4], 10) : new Date().getFullYear();
  if (y < 100) y += 2000;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(y, month - 1, day);
  if (d.getFullYear() !== y || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return startOfDay(x);
}

function buildQuickPicks(): { label: string; date: Date }[] {
  const t = startOfDay(new Date());
  return [
    { label: 'Today', date: t },
    { label: 'Tomorrow', date: addDays(t, 1) },
    { label: 'In 7 days', date: addDays(t, 7) },
    { label: 'In 14 days', date: addDays(t, 14) },
    { label: 'In 30 days', date: addDays(t, 30) },
  ];
}

/** HH:mm time picker cell — renders an inline <input type="time"> */
function TimePickerCell({
  value,
  onSave,
}: {
  value: string | null | undefined;
  onSave: (val: string) => void;
}) {
  const strValue = value == null ? '' : String(value).trim();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(strValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(strValue);
  }, [strValue, editing]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = (v: string) => {
    setEditing(false);
    if (v !== strValue) onSave(v);
  };

  if (editing) {
    return (
      <textarea
        ref={(el) => {
          if (el) {
            el.style.height = '0';
            el.style.height = Math.min(el.scrollHeight, 120) + 'px';
          }
        }}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          e.target.style.height = '0';
          e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
        }}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(draft); }
          if (e.key === 'Escape') { e.preventDefault(); setEditing(false); setDraft(strValue); }
        }}
        className="w-full px-1.5 py-0.5 text-xs border border-[var(--primary)] rounded focus:outline-none focus:ring-1 focus:ring-[var(--primary-light)] bg-[var(--background)] text-[var(--text-primary)] resize-none overflow-wrap-break-word word-break-break-word"
        style={{ maxHeight: '120px' }}
      />
    );
  }

  return (
    <div
      className="editable-cell flex items-center gap-1.5 cursor-pointer group/tc"
      onDoubleClick={() => setEditing(true)}
      title="Double-click to edit time"
    >
      {strValue ? (
        <span className="flex items-center gap-1 text-xs text-[var(--text-secondary)] tabular-nums">
          <Clock className="shrink-0 text-[var(--text-tertiary)] group-hover/tc:text-[var(--primary)]" size={12} aria-hidden />
          {strValue}
        </span>
      ) : (
        <span className="text-xs text-[var(--text-tertiary)] group-hover/tc:text-[var(--primary)] transition-colors">
          -- : --
        </span>
      )}
    </div>
  );
}

/** Combined "DD/MM/YYYY HH:mm" picker — opens the calendar then offers a time field */
function DateTimePickerCell({
  value,
  onSave,
  isCompleted,
  endDatetimeStr,
}: {
  value: string | null | undefined;
  onSave: (val: string) => void;
  isCompleted?: boolean;
  endDatetimeStr?: string | null;
}) {
  // value format: "DD/MM/YYYY HH:mm" or "" or legacy "DD/MM/YYYY"
  const strValue = value == null ? '' : String(value).trim();
  const [dateStr, timeStr] = (() => {
    const parts = strValue.split(' ');
    return [parts[0] ?? '', parts[1] ?? ''];
  })();

  const [open, setOpen] = useState(false);
  const [localDate, setLocalDate] = useState(dateStr);
  const [localTime, setLocalTime] = useState(timeStr);
  const [search, setSearch] = useState('');
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const anchorRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openedAtRef = useRef(0);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const parsedDate = parseTaskDate(localDate);

  const updatePos = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const panelW = 320;
    let left = r.left;
    if (left + panelW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - panelW - 8);
    let top = r.bottom + 4;
    const estH = 530;
    if (top + estH > window.innerHeight - 8) top = Math.max(8, r.top - estH);
    setPos({ top, left });
  }, []);

  const openPicker = useCallback(() => {
    openedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const parts = strValue.split(' ');
    setLocalDate(parts[0] ?? '');
    setLocalTime(parts[1] ?? '');
    const base = parseTaskDate(parts[0] ?? '') ?? new Date();
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setSearch('');
    setOpen(true);
  }, [strValue]);

  useEffect(() => {
    if (!open) return;
    updatePos();
    const t = setTimeout(() => searchInputRef.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open]);

  const commit = (d: Date, t: string) => {
    const formatted = t ? `${formatTaskDate(d)} ${t}` : formatTaskDate(d);
    onSave(formatted);
    setOpen(false);
  };

  const pickDay = (d: Date) => {
    setLocalDate(formatTaskDate(d));
  };

  const apply = () => {
    if (!localDate) return;
    const d = parseTaskDate(localDate);
    if (!d) return;
    commit(d, localTime);
  };

  const clearAll = () => { onSave(''); setOpen(false); };

  const quickPicks = buildQuickPicks();
  const q = search.trim().toLowerCase();
  const filteredQuick = q.length === 0 ? quickPicks
    : quickPicks.filter(p =>
        p.label.toLowerCase().includes(q) ||
        formatTaskDate(p.date).includes(search.trim()));

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDow = new Date(viewYear, viewMonth, 1).getDay();
  const today = startOfDay(new Date());
  const calendarCells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i++) calendarCells.push(null);
  for (let d = 1; d <= daysInMonth; d++) calendarCells.push(d);

  const panel = open && typeof document !== 'undefined' && createPortal(
    <>
      <div className="fixed inset-0 z-[85] mav-soft-overlay" aria-hidden
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (now - openedAtRef.current < 350) return;
          setOpen(false);
        }} />
      <div role="dialog" aria-label="Choose date and time" aria-modal="true"
        className="fixed z-[90] w-80 max-w-[calc(100vw-16px)] rounded-2xl border border-[var(--border-color)] text-xs shadow-2xl overflow-hidden flex flex-col max-h-[min(560px,calc(100vh-24px))] mav-soft-popover"
        style={{ top: pos.top, left: pos.left }}>

        {/* Header */}
        <div className="flex items-start justify-between gap-2 px-4 pt-3 pb-2 border-b border-[var(--border-color)] bg-[var(--sidebar-hover)]">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--primary)]">Date & Time</p>
            <p className="text-xl font-light text-[var(--text-primary)] leading-tight tracking-tight mt-0.5 truncate">
              {localDate || 'Select date'}
              {localTime ? <span className="text-[var(--text-tertiary)]"> · {localTime}</span> : null}
            </p>
          </div>
          <button type="button" aria-label="Close"
            className="shrink-0 rounded-full p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-primary)] transition-colors"
            onClick={() => setOpen(false)}>
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="px-4 pt-3 pb-2 space-y-3 overflow-y-auto flex-1 min-h-0">
          {/* Search */}
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none" strokeWidth={2} />
            <input ref={searchInputRef} type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search dates…" autoComplete="off"
              className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-[var(--sidebar-bg)] text-[var(--text-primary)] text-[13px] placeholder:text-[var(--text-tertiary)] border-0 shadow-inner ring-1 ring-[var(--border-color)] focus:outline-none focus:bg-[var(--background)] focus:ring-2 focus:ring-[var(--primary)] transition-[box-shadow,background-color]" />
          </div>

          {/* Quick picks */}
          {q.length === 0 && filteredQuick.length > 0 && (
            <div>
              <p className="text-[11px] font-medium text-[var(--text-tertiary)] mb-2">Suggestions</p>
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {filteredQuick.map(p => (
                  <button key={p.label} type="button" onClick={() => pickDay(p.date)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium border transition-colors ${localDate === formatTaskDate(p.date) ? 'bg-[var(--primary)] text-white border-[var(--primary)]' : 'bg-[var(--sidebar-bg)] text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] border-[var(--border-color)]'}`}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Calendar */}
          <div>
            <div className="flex items-center justify-between mb-2 px-0.5">
              <button type="button" aria-label="Previous month"
                className="rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] transition-colors"
                onClick={() => { const m = viewMonth - 1; if (m < 0) { setViewMonth(11); setViewYear(y => y - 1); } else setViewMonth(m); }}>
                <ChevronLeft size={20} strokeWidth={2} />
              </button>
              <div className="flex flex-col items-center">
                <span className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
                  {new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </span>
                <button type="button" className="text-[11px] font-medium text-[var(--primary)] hover:underline mt-0.5"
                  onClick={() => { const n = new Date(); setViewYear(n.getFullYear()); setViewMonth(n.getMonth()); }}>
                  Today
                </button>
              </div>
              <button type="button" aria-label="Next month"
                className="rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] transition-colors"
                onClick={() => { const m = viewMonth + 1; if (m > 11) { setViewMonth(0); setViewYear(y => y + 1); } else setViewMonth(m); }}>
                <ChevronRight size={20} strokeWidth={2} />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0 mb-1.5 text-center">
              {CAL_DAYS_SHORT.map((d, wi) => (
                <div key={`${wi}-${d}`} className="text-[11px] font-medium text-[var(--text-tertiary)] py-1">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-1 place-items-center">
              {calendarCells.map((day, idx) =>
                day === null ? <div key={`e-${idx}`} className="w-9 h-9" /> : (() => {
                  const isSelected = localDate === formatTaskDate(new Date(viewYear, viewMonth, day));
                  const isToday = today.getFullYear() === viewYear && today.getMonth() === viewMonth && today.getDate() === day;
                  return (
                    <button key={`${viewYear}-${viewMonth}-${day}`} type="button"
                      onClick={() => pickDay(new Date(viewYear, viewMonth, day))}
                      className={`relative w-9 h-9 rounded-full text-[13px] flex flex-col items-center justify-center transition-colors ${isSelected ? 'bg-[var(--primary)] text-white font-medium shadow-md' : isToday ? 'font-semibold text-[var(--primary)] hover:bg-[var(--primary-light)]' : 'text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)]'}`}>
                      {day}
                      {isToday && !isSelected && <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[var(--primary)]" aria-hidden />}
                    </button>
                  );
                })()
              )}
            </div>
          </div>

          {/* Time input */}
          <div>
            <p className="text-[11px] font-medium text-[var(--text-tertiary)] mb-1.5">Time (HH:mm)</p>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Clock size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none" />
                <input type="time" value={localTime}
                  onChange={e => setLocalTime(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl text-[13px] bg-[var(--sidebar-bg)] text-[var(--text-primary)] ring-1 ring-[var(--border-color)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] transition-[box-shadow]" />
              </div>
              {localTime && (
                <button type="button" onClick={() => setLocalTime('')}
                  className="p-1.5 rounded-lg text-[var(--text-tertiary)] hover:text-red-500 hover:bg-[var(--sidebar-hover)] transition-colors">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[var(--border-color)] bg-[var(--sidebar-bg)] flex items-center justify-between gap-2 shrink-0">
          <button type="button" onClick={clearAll}
            className="px-3 py-1.5 text-[13px] font-medium text-[var(--text-tertiary)] hover:text-red-500 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors">
            Clear
          </button>
          <button type="button" onClick={apply} disabled={!localDate}
            className="px-4 py-1.5 text-[13px] font-semibold rounded-lg bg-[var(--primary)] text-white disabled:opacity-40 hover:opacity-90 transition-opacity">
            Apply
          </button>
        </div>
      </div>
    </>,
    document.body
  );

  // Display
  const rawDate = strValue.split(' ')[0] ?? '';
  const displayTime = strValue.split(' ')[1] ?? '';
  const parsed = parseTaskDate(rawDate);
  const todayRef = startOfDay(new Date());
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let prettyDate = rawDate;
  if (parsed) {
    const diffDays = Math.round((startOfDay(parsed).getTime() - todayRef.getTime()) / 86400000);
    if (diffDays === 0) prettyDate = 'Today';
    else if (diffDays === 1) prettyDate = 'Tomorrow';
    else if (diffDays === -1) prettyDate = 'Yesterday';
    if (diffDays !== 0 && diffDays !== 1 && diffDays !== -1) {
      const sameYear = parsed.getFullYear() === todayRef.getFullYear();
      prettyDate = sameYear
        ? `${parsed.getDate()} ${MONTHS_SHORT[parsed.getMonth()]}`
        : `${parsed.getDate()} ${MONTHS_SHORT[parsed.getMonth()]} ${String(parsed.getFullYear()).slice(-2)}`;
    }
  }

  // Color based on task urgency (using end_datetime as deadline reference)
  let relClass = '';
  if (isCompleted) {
    relClass = 'text-green-500';
  } else {
    const urgencyStr = ((endDatetimeStr != null ? endDatetimeStr : strValue) || '').trim();
    const [uDatePart, uTimePart] = urgencyStr.split(' ');
    const uDate = parseTaskDate(uDatePart ?? '');
    if (uDate) {
      let deadlineMs: number;
      if (uTimePart) {
        const [h, m] = uTimePart.split(':').map(Number);
        const d = new Date(uDate);
        d.setHours(h, m, 0, 0);
        deadlineMs = d.getTime();
      } else {
        deadlineMs = uDate.getTime() + 86399999; // end of day
      }
      const diffDays = (deadlineMs - Date.now()) / 86400000;
      if (diffDays <= 3) relClass = 'text-red-500';
      else if (diffDays <= 7) relClass = 'text-orange-500';
      else relClass = 'text-blue-500';
    }
  }
  const fullTitle = rawDate ? `${rawDate}${displayTime ? ' ' + displayTime : ''}` : '';

  return (
    <>
      <div ref={anchorRef} role="button" tabIndex={0} title={fullTitle}
        className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] text-[var(--text-secondary)] rounded px-1 -mx-1 py-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)] inline-flex items-center gap-1.5 max-w-full"
        onPointerDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); openPicker(); }}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openPicker(); } }}>
        {rawDate ? (
          <>
            <CalendarClock size={12} className={`shrink-0 ${relClass ? relClass : 'text-[var(--text-tertiary)]'}`} aria-hidden />
            <span className="flex flex-col leading-tight tabular-nums min-w-0">
              <span className={`truncate ${relClass || ''}`}>{prettyDate}</span>
              {displayTime ? (
                <span className="text-[10px] text-[var(--text-tertiary)] truncate">{displayTime}</span>
              ) : null}
            </span>
          </>
        ) : (
          <span className="text-[var(--text-tertiary)]">—</span>
        )}
      </div>
      {panel}
    </>
  );
}

function DatePickerCell({
  value,
  onSave,
}: {
  value: string | null | undefined;
  onSave: (val: string) => void;
}) {
  const strValue = value == null ? '' : String(value).trim();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const anchorRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openedAtRef = useRef(0);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const parsedValue = parseTaskDate(strValue);

  const openPicker = useCallback(() => {
    openedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setOpen(true);
  }, []);

  const updatePanelPosition = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const panelW = 320;
    let left = r.left;
    if (left + panelW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - panelW - 8);
    if (left < 8) left = 8;
    let top = r.bottom + 4;
    const estH = 480;
    if (top + estH > window.innerHeight - 8) top = Math.max(8, r.top - estH);
    setPos({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    const base = parseTaskDate(strValue) ?? new Date();
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setSearch('');
    updatePanelPosition();
    const t = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, strValue, updatePanelPosition]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      updatePanelPosition();
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [open, updatePanelPosition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const commit = (d: Date) => {
    onSave(formatTaskDate(d));
    setOpen(false);
  };

  const clearDate = () => {
    onSave('');
    setOpen(false);
  };

  const quickPicks = buildQuickPicks();
  const q = search.trim().toLowerCase();
  const filteredQuick =
    q.length === 0
      ? quickPicks
      : quickPicks.filter(
          (p) =>
            p.label.toLowerCase().includes(q) ||
            formatTaskDate(p.date).includes(search.trim()) ||
            p.date.toLocaleDateString(undefined, { weekday: 'long' }).toLowerCase().includes(q)
        );

  const typedDate = tryParseTypedDate(search);
  const showTypedApply = typedDate !== null && search.trim().length > 0;

  const scanMatches: { label: string; date: Date }[] = [];
  if (q.length >= 2 && !showTypedApply) {
    const t = startOfDay(new Date());
    for (let i = 0; i <= 200; i++) {
      const d = addDays(t, i);
      const fmt = formatTaskDate(d);
      const verbal = d.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
      if (
        verbal.toLowerCase().includes(q) ||
        fmt.includes(search.trim()) ||
        fmt.replace(/\//g, '').includes(q.replace(/\D/g, ''))
      ) {
        scanMatches.push({ label: `${fmt} · ${verbal}`, date: d });
        if (scanMatches.length >= 10) break;
      }
    }
  }

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDow = new Date(viewYear, viewMonth, 1).getDay();
  const today = startOfDay(new Date());

  const handleNativeDateChange = (iso: string) => {
    const d = fromIsoDate(iso);
    if (d) commit(d);
  };

  const calendarCells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i++) calendarCells.push(null);
  for (let d = 1; d <= daysInMonth; d++) calendarCells.push(d);

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const hideQuickChips = showTypedApply || (q.length >= 2 && scanMatches.length > 0);

  const goTodayMonth = () => {
    const n = new Date();
    setViewYear(n.getFullYear());
    setViewMonth(n.getMonth());
  };

  const panel =
    open &&
    typeof document !== 'undefined' &&
    createPortal(
      <>
        <div
          className="fixed inset-0 z-[85] mav-soft-overlay"
          aria-hidden
          onPointerDown={(e) => {
            if (e.target !== e.currentTarget) return;
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (now - openedAtRef.current < 350) return;
            setOpen(false);
          }}
        />
        <div
          role="dialog"
          aria-label="Choose date"
          aria-modal="true"
          className="fixed z-[90] w-80 max-w-[calc(100vw-16px)] rounded-2xl border border-[var(--border-color)] text-xs shadow-2xl overflow-hidden flex flex-col max-h-[min(520px,calc(100vh-24px))] mav-soft-popover"
          style={{ top: pos.top, left: pos.left }}
        >
          <div className="flex items-start justify-between gap-2 px-4 pt-3 pb-2 border-b border-[var(--border-color)] bg-[var(--sidebar-hover)]">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--primary)] text-shadow-glow">Date</p>
              <p className="text-2xl font-light text-[var(--text-primary)] leading-tight tracking-tight mt-0.5 truncate">
                {parsedValue
                  ? parsedValue.toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })
                  : 'Select date'}
              </p>
              <p className="text-[13px] text-[var(--text-tertiary)] mt-1 truncate">
                {parsedValue ? formatTaskDate(parsedValue) : 'Type below or tap the calendar'}
              </p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-full p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-primary)] transition-colors"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <X size={18} strokeWidth={2} />
            </button>
          </div>

          <div className="px-4 pt-3 pb-2 space-y-3 overflow-y-auto flex-1 min-h-0">
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none"
                strokeWidth={2}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dates or type 25/12/2026"
                autoComplete="off"
                className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-[var(--sidebar-bg)] text-[var(--text-primary)] text-[13px] placeholder:text-[var(--text-tertiary)] border-0 shadow-inner ring-1 ring-[var(--border-color)] focus:outline-none focus:bg-[var(--background)] focus:ring-2 focus:ring-[var(--primary)] transition-[box-shadow,background-color]"
              />
            </div>

            {showTypedApply && typedDate && (
              <button
                type="button"
                onClick={() => commit(typedDate)}
                className="w-full flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] font-medium text-left hover:bg-blue-100/90 ring-1 ring-blue-200/60 transition-colors"
              >
                <span>Use this date</span>
                <span className="tabular-nums font-semibold">{formatTaskDate(typedDate)}</span>
              </button>
            )}

            {!hideQuickChips && filteredQuick.length > 0 && (
              <div>
                <p className="text-[11px] font-medium text-[var(--text-tertiary)] mb-2">Suggestions</p>
                <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 snap-x snap-mandatory [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  {filteredQuick.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => commit(p.date)}
                      className="snap-start shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium bg-[var(--sidebar-bg)] text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] active:scale-[0.98] transition-transform border border-[var(--border-color)]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {scanMatches.length > 0 && (
              <div>
                <p className="text-[11px] font-medium text-[var(--text-tertiary)] mb-1.5">Matching dates</p>
                <div className="max-h-[120px] overflow-y-auto rounded-xl bg-[var(--sidebar-bg)] ring-1 ring-[var(--border-color)]">
                  {scanMatches.map((s) => (
                    <button
                      key={`${s.date.getTime()}-${s.label}`}
                      type="button"
                      onClick={() => commit(s.date)}
                      className="w-full text-left px-3 py-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--background)] border-b border-[var(--border-color)] last:border-0 truncate"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-1">
              <div className="flex items-center justify-between mb-2 px-0.5">
                <button
                  type="button"
                  aria-label="Previous month"
                  className="rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] active:bg-[var(--sidebar-active)] transition-colors"
                  onClick={() => {
                    const m = viewMonth - 1;
                    if (m < 0) {
                      setViewMonth(11);
                      setViewYear((y) => y - 1);
                    } else setViewMonth(m);
                  }}
                >
                  <ChevronLeft size={20} strokeWidth={2} />
                </button>
                <div className="flex flex-col items-center min-w-0">
                  <span className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">{monthTitle}</span>
                  <button
                    type="button"
                    className="text-[11px] font-medium text-[var(--primary)] hover:underline mt-0.5"
                    onClick={goTodayMonth}
                  >
                    Today
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Next month"
                  className="rounded-full p-2 text-gray-600 hover:bg-gray-100 active:bg-gray-200/80 transition-colors"
                  onClick={() => {
                    const m = viewMonth + 1;
                    if (m > 11) {
                      setViewMonth(0);
                      setViewYear((y) => y + 1);
                    } else setViewMonth(m);
                  }}
                >
                  <ChevronRight size={20} strokeWidth={2} />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-0 mb-1.5 text-center">
                {CAL_DAYS_SHORT.map((d, wi) => (
                  <div key={`${wi}-${d}`} className="text-[11px] font-medium text-[var(--text-tertiary)] py-1">
                    {d}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-1 place-items-center">
                {calendarCells.map((day, idx) =>
                  day === null ? (
                    <div key={`e-${idx}`} className="w-9 h-9" />
                  ) : (
                    (() => {
                      const isSelected =
                        parsedValue &&
                        parsedValue.getFullYear() === viewYear &&
                        parsedValue.getMonth() === viewMonth &&
                        parsedValue.getDate() === day;
                      const isToday =
                        today.getFullYear() === viewYear &&
                        today.getMonth() === viewMonth &&
                        today.getDate() === day;
                      return (
                        <button
                          key={`${viewYear}-${viewMonth}-${day}`}
                          type="button"
                          onClick={() => commit(new Date(viewYear, viewMonth, day))}
                          className={`relative w-9 h-9 rounded-full text-[13px] flex flex-col items-center justify-center leading-none transition-colors ${
                            isSelected
                              ? 'bg-[var(--primary)] text-white font-medium shadow-md shadow-blue-600/25'
                              : isToday
                                ? 'font-semibold text-[var(--primary)] hover:bg-[var(--primary-light)]'
                                : 'text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)]'
                          }`}
                        >
                          {day}
                          {isToday && !isSelected && (
                            <span
                              className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[var(--primary)]"
                              aria-hidden
                            />
                          )}
                        </button>
                      );
                    })()
                  )
                )}
              </div>
            </div>
          </div>

          <div className="px-4 py-3 border-t border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col gap-2 shrink-0">
            <details className="group rounded-xl ring-1 ring-[var(--border-color)] bg-[var(--background)] open:shadow-sm">
              <summary className="cursor-pointer list-none px-3 py-2 text-[12px] text-[var(--text-secondary)] flex items-center justify-between gap-2 select-none [&::-webkit-details-marker]:hidden">
                <span>Manual input</span>
                <ChevronDown size={14} className="text-[var(--text-tertiary)] shrink-0 group-open:rotate-180 transition-transform" aria-hidden />
              </summary>
              <div className="px-3 pb-3 pt-0">
                <input
                  type="date"
                  value={parsedValue ? toIsoDate(parsedValue) : ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v) handleNativeDateChange(v);
                  }}
                  className="w-full mt-1 text-[13px] rounded-lg border border-[var(--border-color)] bg-[var(--sidebar-bg)] px-2 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                />
              </div>
            </details>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearDate}
                className="px-3 py-1.5 text-[13px] font-medium text-[var(--primary)] hover:bg-[var(--primary-light)] rounded-lg transition-colors"
              >
                Clear date
              </button>
            </div>
          </div>
        </div>
      </>,
      document.body
    );

  const MONTHS_SHORT_DP = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const todayRefDp = startOfDay(new Date());
  let prettyDp = strValue;
  let relClassDp = '';
  if (parsedValue) {
    const diff = Math.round((startOfDay(parsedValue).getTime() - todayRefDp.getTime()) / 86400000);
    if (diff === 0) { prettyDp = 'Today'; relClassDp = 'text-[var(--primary)] font-medium'; }
    else if (diff === 1) prettyDp = 'Tomorrow';
    else if (diff === -1) { prettyDp = 'Yesterday'; relClassDp = 'text-red-500'; }
    else if (diff < -1) { relClassDp = 'text-red-500'; }
    if (diff !== 0 && diff !== 1 && diff !== -1) {
      const sameYear = parsedValue.getFullYear() === todayRefDp.getFullYear();
      prettyDp = sameYear
        ? `${parsedValue.getDate()} ${MONTHS_SHORT_DP[parsedValue.getMonth()]}`
        : `${parsedValue.getDate()} ${MONTHS_SHORT_DP[parsedValue.getMonth()]} ${String(parsedValue.getFullYear()).slice(-2)}`;
    }
  }

  return (
    <>
      <div
        ref={anchorRef}
        role="button"
        tabIndex={0}
        title={strValue}
        className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] text-[var(--text-secondary)] rounded px-1 -mx-1 py-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)] inline-flex items-center gap-1.5 max-w-full"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          openPicker();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            openPicker();
          }
        }}
      >
        {strValue ? (
          <>
            <Calendar size={12} className={`shrink-0 ${relClassDp || 'text-[var(--text-tertiary)]'}`} aria-hidden />
            <span className={`tabular-nums truncate ${relClassDp || ''}`}>{prettyDp}</span>
          </>
        ) : (
          <span className="text-[var(--text-tertiary)]">—</span>
        )}
      </div>
      {panel}
    </>
  );
}

const HOUR_OPTIONS = Array.from({ length: 48 }, (_, i) => (i + 1) * 0.5);
const DAY_OPTIONS = Array.from({ length: 62 }, (_, i) => (i + 1) * 0.5);

function TimeToDoCell({
  value,
  onSave,
}: {
  value: string | null | undefined;
  onSave: (val: string) => void;
}) {
  const strValue = value == null ? '' : String(value).trim();
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<'hours' | 'days' | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    setUnit(null);
  };

  const pick = (n: number) => {
    const label = n === 1 ? (unit === 'hours' ? '1 hour' : '1 day') : `${n} ${unit}`;
    onSave(label);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const options = unit === 'hours' ? HOUR_OPTIONS : unit === 'days' ? DAY_OPTIONS : [];

  const panel =
    open &&
    typeof document !== 'undefined' &&
    createPortal(
      <>
        <div className="fixed inset-0 z-[85]" onClick={close} />
        <div
          className="fixed z-[90] w-48 rounded-xl border border-[var(--border-color)] shadow-xl overflow-hidden mav-soft-popover"
          style={{
            top: (() => {
              const r = anchorRef.current?.getBoundingClientRect();
              if (!r) return 0;
              return Math.min(r.bottom + 4, window.innerHeight - 280);
            })(),
            left: (() => {
              const r = anchorRef.current?.getBoundingClientRect();
              if (!r) return 0;
              return Math.min(r.left, window.innerWidth - 200);
            })(),
          }}
        >
          {!unit ? (
            <div className="py-1">
              <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-[var(--text-tertiary)] tracking-wide">Unit</div>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--sidebar-hover)] flex items-center gap-2 text-[var(--text-primary)]"
                onClick={() => setUnit('hours')}
              >
                <Clock size={13} className="text-[var(--primary)]" />
                Hours
              </button>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--sidebar-hover)] flex items-center gap-2 text-[var(--text-primary)]"
                onClick={() => setUnit('days')}
              >
                <Calendar size={13} className="text-[var(--orange)]" />
                Days
              </button>
              {strValue && (
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-xs text-[var(--danger)] hover:bg-[var(--sidebar-hover)] border-t border-[var(--border-color)]"
                  onClick={() => { onSave(''); close(); }}
                >
                  Clear
                </button>
              )}
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[var(--border-color)]">
                <button
                  type="button"
                  className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded text-[var(--text-secondary)]"
                  onClick={() => setUnit(null)}
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="text-xs font-semibold text-[var(--text-primary)] capitalize">{unit}</span>
              </div>
              <div className="max-h-[220px] overflow-y-auto py-1">
                {options.map((n) => {
                  const label = n === 1 ? (unit === 'hours' ? '1 hour' : '1 day') : `${n} ${unit}`;
                  const isActive = strValue === label || strValue === `${n} ${unit === 'hours' ? 'hour' : 'day'}`;
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--sidebar-hover)] ${isActive ? 'bg-[var(--sidebar-active)] text-[var(--primary)] font-medium' : 'text-[var(--text-primary)]'}`}
                      onClick={() => pick(n)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </>,
      document.body
    );

  return (
    <>
      <div
        ref={anchorRef}
        role="button"
        tabIndex={0}
        className="editable-cell text-xs cursor-pointer hover:bg-[var(--sidebar-hover)] rounded px-0.5 -mx-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)]"
        onClick={(e) => { e.stopPropagation(); setOpen(true); setUnit(null); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setOpen(true); setUnit(null); }
        }}
      >
        {strValue || <span className="text-gray-300">—</span>}
      </div>
      {panel}
    </>
  );
}

type ContextMenuState = {
  x: number;
  y: number;
  taskId: string;
  taskTitle: string;
} | null;

function PriorityBadge({ priority }: { priority: string }) {
  const cls =
    priority === 'Important'
      ? 'priority-important'
      : priority === 'Low'
      ? 'priority-low'
      : 'priority-normal';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>
      {priority}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  const cls =
    s === 'completed'
      ? 'status-completed'
      : (s === 'in process' || s === 'in progress')
      ? 'status-in-process'
      : s === 'stalled'
      ? 'status-stalled'
      : s === 'todo'
      ? 'status-todo'
      : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

function EditableCell({
  value,
  onSave,
  type = 'text',
  onContextMenu,
}: {
  value: string | null | undefined;
  onSave: (val: string) => void;
  type?: 'text' | 'date';
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const strValue = value == null ? '' : String(value);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(strValue);
  const cellRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [floatStyle, setFloatStyle] = useState<React.CSSProperties>({});

  useEffect(() => {
    if (!editing) setEditValue(strValue);
  }, [strValue, editing]);

  // When entering edit mode, compute the floating input position to align with the cell
  useEffect(() => {
    if (editing && cellRef.current) {
      const rect = cellRef.current.getBoundingClientRect();
      const minH = Math.max(rect.height, 34);
      setFloatStyle({
        position: 'fixed',
        top: rect.top,
        left: rect.left,
        minWidth: Math.max(rect.width, 220),
        width: 'auto',
        maxWidth: 480,
        minHeight: minH,
        zIndex: 9999,
      });
      // Focus after paint so textarea is fully mounted
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.style.height = '0';
        el.style.height = el.scrollHeight + 'px';
        el.selectionStart = el.selectionEnd = el.value.length;
      });
    }
  }, [editing]);

  const handleSave = () => {
    setEditing(false);
    if (editValue !== strValue) onSave(editValue);
  };

  return (
    <>
      <div
        ref={cellRef}
        className="editable-cell text-xs"
        onDoubleClick={(e) => {
          e.stopPropagation();
          setEditValue(strValue);
          setEditing(true);
        }}
        onContextMenu={onContextMenu}
      >
        {strValue || <span className="text-gray-300">—</span>}
      </div>

      {editing && createPortal(
        <>
          {/* Click-outside backdrop */}
          <div className="fixed inset-0 z-[9998]" onMouseDown={handleSave} />
          <textarea
            ref={textareaRef}
            value={editValue}
            onChange={(e) => {
              setEditValue(e.target.value);
              e.target.style.height = '0';
              e.target.style.height = e.target.scrollHeight + 'px';
            }}
            onBlur={handleSave}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                handleSave();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setEditValue(strValue);
                setEditing(false);
              }
            }}
            className="px-2.5 py-2 text-xs border-2 border-[var(--primary)] rounded-lg focus:outline-none bg-[var(--background)] text-[var(--text-primary)] shadow-2xl resize-none overflow-hidden"
            style={{
              ...floatStyle,
              height: 'auto',
              boxSizing: 'border-box',
              lineHeight: '1.4',
              wordBreak: 'break-all',
              overflowWrap: 'anywhere',
            }}
          />
        </>,
        document.body
      )}

    </>
  );
}

/* ── Assignees multi-select picker cell ── */
function AssigneesCell({
  task,
  assignableUsers,
  onUpdateTask,
}: {
  task: Task;
  assignableUsers: AssignableUser[];
  onUpdateTask: (id: string, data: Partial<Task>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const triggerRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const selected = task.assigned_user_ids ?? [];

  useEffect(() => {
    if (open && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: r.left });
    }
  }, [open]);

  const toggle = (uid: string) => {
    const next = selected.includes(uid) ? selected.filter(x => x !== uid) : [...selected, uid];
    const names = next.map(id => assignableUsers.find(u => u.id === id)?.name || '').filter(Boolean).join(', ');
    onUpdateTask(task.id, { assigned_user_ids: next, assignees: names });
  };

  const filtered = assignableUsers.filter(u => {
    if (!search) return true;
    const q = search.toLowerCase();
    return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  return (
    <>
      <div
        ref={triggerRef}
        className="editable-cell text-xs cursor-pointer min-h-[20px]"
        onClick={() => setOpen(v => !v)}
      >
        {selected.length === 0 ? (
          <span className="text-gray-300">—</span>
        ) : (
          <span className="flex flex-wrap gap-0.5">
            {selected.map(uid => {
              const u = assignableUsers.find(x => x.id === uid);
              return (
                <span key={uid} className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full text-[10px] font-medium" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>
                  {u?.name || u?.email || uid.slice(0, 6)}
                </span>
              );
            })}
          </span>
        )}
      </div>
      {open && pos && createPortal(
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => { setOpen(false); setSearch(''); }} />
          <div
            className="fixed z-[9999] w-60 rounded-xl shadow-2xl border max-h-56 overflow-hidden flex flex-col"
            style={{ top: pos.top, left: pos.left, background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)' }}
          >
            <div className="p-2 border-b shrink-0" style={{ borderColor: 'var(--border-color)' }}>
              <input
                autoFocus
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search..."
                className="w-full px-2.5 py-1.5 text-[12px] rounded-lg outline-none"
                style={{ background: 'var(--input-bg)', color: 'var(--text-primary)' }}
                onClick={e => e.stopPropagation()}
              />
            </div>
            <div className="overflow-y-auto flex-1">
              {filtered.map(u => {
                const sel = selected.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    className="w-full flex items-center gap-2 px-3 py-2 text-[12px] hover:bg-[var(--sidebar-hover)] transition-colors"
                    onClick={() => toggle(u.id)}
                  >
                    <span className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>
                      {(u.name || u.email)[0]?.toUpperCase()}
                    </span>
                    <div className="flex-1 text-left min-w-0">
                      <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>{u.name || 'Unnamed'}</div>
                      <div className="truncate" style={{ color: 'var(--text-tertiary)', fontSize: '10px' }}>{u.email}</div>
                    </div>
                    {sel && <Check size={12} style={{ color: 'var(--primary)', flexShrink: 0 }} />}
                  </button>
                );
              })}
              {filtered.length === 0 && (
                <div className="px-3 py-4 text-[12px] text-center" style={{ color: 'var(--text-tertiary)' }}>No users found</div>
              )}
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  );
}

interface SelectOption {
  value: string;
  label: string;
}

function SelectCell({
  value,
  options,
  onSave,
  renderBadge,
  onAddOption,
}: {
  value: string;
  options: readonly SelectOption[];
  onSave: (val: string) => void;
  renderBadge: (val: string) => React.ReactNode;
  onAddOption?: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        className="flex items-center gap-1 w-full px-1 py-0.5 hover:bg-[var(--sidebar-hover)] rounded"
        onClick={() => setOpen(!open)}
      >
        {renderBadge(value)}
        <ChevronDown size={10} className="text-[var(--text-tertiary)] ml-auto" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 top-full left-0 mt-1 rounded-xl shadow-lg border border-[var(--border-color)] py-1 min-w-[120px] mav-soft-popover">
            {options.map((opt) => (
              <button
                key={opt.value}
                className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center gap-2 text-[var(--text-primary)]"
                onClick={() => {
                  onSave(opt.value);
                  setOpen(false);
                }}
              >
                {renderBadge(opt.label)}
              </button>
            ))}
            {onAddOption && (
              <button
                className="w-full px-3 py-2 text-xs text-left hover:bg-[var(--primary-light)] text-[var(--primary)] font-medium flex items-center gap-2 border-t border-[var(--border-color)] mt-1"
                onClick={() => {
                  onAddOption();
                  setOpen(false);
                }}
              >
                <Plus size={12} strokeWidth={3} />
                Add new status
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function WorkForCell({
  value,
  projectNames,
  onSave,
}: {
  value: string;
  projectNames: string[];
  onSave: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        className="flex items-center gap-1 w-full px-1 py-0.5 hover:bg-[var(--sidebar-hover)] rounded text-xs"
        onClick={() => setOpen(!open)}
      >
        {value ? (
          <span className="text-[var(--primary)] font-medium">{value}</span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
        <ChevronDown size={10} className="text-[var(--text-tertiary)] ml-auto" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 top-full left-0 mt-1 rounded-xl shadow-lg border border-[var(--border-color)] py-1 min-w-[160px] max-h-[200px] overflow-y-auto mav-soft-popover">
            <button
              className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]"
              onClick={() => { onSave(''); setOpen(false); }}
            >
              None
            </button>
            {projectNames.map((name) => (
              <button
                key={name}
                className={`w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] ${
                  value === name ? 'bg-[var(--sidebar-active)] text-[var(--primary)] font-medium' : 'text-[var(--text-primary)]'
                }`}
                onClick={() => { onSave(name); setOpen(false); }}
              >
                {name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const DROPDOWN_COLORS = ['#3b82f6','#22c55e','#ef4444','#f59e0b','#a855f7','#06b6d4','#ec4899','#64748b','#f97316','#14b8a6'];
const getRandomColor = () => DROPDOWN_COLORS[Math.floor(Math.random() * DROPDOWN_COLORS.length)];

function CustomDropdownCell({
  value,
  options,
  onSave,
  onUpdateOptions,
}: {
  value: string;
  options: DropdownOption[];
  onSave: (val: string) => void;
  onUpdateOptions?: (opts: DropdownOption[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const current = options.find((o) => o.value === value);

  const filteredOptions = options.filter(opt => 
    opt.label.toLowerCase().includes(search.toLowerCase())
  );

  const exactMatch = options.some(opt => 
    opt.label.trim().toLowerCase() === search.trim().toLowerCase()
  );

  const showCreateButton = search.trim() !== '' && !exactMatch && onUpdateOptions;

  return (
    <div className="relative">
      <button
        className="flex items-center gap-1.5 w-full px-1 py-0.5 hover:bg-[var(--sidebar-hover)] rounded text-xs text-[var(--text-primary)] transition-colors"
        onClick={() => setOpen(!open)}
      >
        {current ? (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium text-white" style={{ backgroundColor: current.color }}>
            {current.label}
          </span>
        ) : (
          <span className="text-[var(--text-tertiary)]">—</span>
        )}
        <ChevronDown size={10} className="text-[var(--text-tertiary)] ml-auto" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => { setOpen(false); setSearch(''); }} />
          <div className="absolute z-20 top-full left-0 mt-1 rounded-xl shadow-xl border border-[var(--border-color)] py-1.5 min-w-[160px] max-h-[250px] overflow-y-auto flex flex-col mav-soft-popover">
            <div className="px-2 py-1 border-b border-[var(--border-color)] mb-1 shrink-0">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search or create..."
                className="w-full text-xs px-2 py-1.5 rounded bg-[var(--sidebar-bg)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                autoFocus
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            
            <div className="overflow-y-auto flex-1 select-none">
              <button
                className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)] flex items-center transition-colors"
                onClick={() => { onSave(''); setOpen(false); setSearch(''); }}
              >
                None
              </button>
              {filteredOptions.map((opt) => (
                <button
                  key={opt.value}
                  className={`w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center gap-2 ${value === opt.value ? 'font-semibold text-[var(--primary)]' : ''} text-[var(--text-primary)] transition-colors`}
                  onClick={() => { onSave(opt.value); setOpen(false); setSearch(''); }}
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                  <span className="truncate flex-1">{opt.label}</span>
                </button>
              ))}
              {showCreateButton && (
                <button
                  className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--primary)] font-medium border-t border-[var(--border-color)] mt-1 flex items-center gap-1.5 transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    const newOpt: DropdownOption = { value: search.trim(), label: search.trim(), color: getRandomColor() };
                    onUpdateOptions?.([...options, newOpt]);
                    onSave(search.trim());
                    setOpen(false);
                    setSearch('');
                  }}
                >
                  <Plus size={12} className="shrink-0" />
                  <span className="truncate">Create &quot;{search.trim()}&quot;</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function NumberCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => {
    const num = draft.trim();
    if (num === '' || !isNaN(Number(num))) onSave(num);
    setEditing(false);
  };

  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none text-right text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      />
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 text-right text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--primary)]"
      onClick={(e) => { e.stopPropagation(); start(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {value !== '' ? <span className="tabular-nums">{value}</span> : <span className="text-[var(--text-tertiary)]">—</span>}
    </div>
  );
}

function CheckboxCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const checked = value === 'true' || value === '1';
  const toggle = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    onSave(checked ? 'false' : 'true');
  };
  return (
    <div className="flex items-center justify-center">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        className="flex items-center justify-center w-5 h-5 rounded transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:ring-offset-1"
        style={checked ? { color: 'var(--primary)' } : { color: 'var(--text-tertiary)' }}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(e); } }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {checked ? <CheckSquare size={15} strokeWidth={2} /> : <Square size={15} strokeWidth={1.5} />}
      </button>
    </div>
  );
}

function UrlCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => { onSave(draft.trim()); setEditing(false); };

  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="url"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        placeholder="https://"
      />
    );
  }
  return (
    <div
      className="editable-cell text-xs flex items-center gap-1 min-w-0"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {value ? (
        <>
          <a
            href={value}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-[var(--primary)] hover:underline truncate min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <Link size={11} className="shrink-0" />
            <span className="truncate">{value.replace(/^https?:\/\//, '')}</span>
          </a>
          <button
            type="button"
            className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] p-0.5 rounded"
            onClick={(e) => { e.stopPropagation(); start(); }}
            aria-label="Edit URL"
          >
            <Pencil size={10} />
          </button>
        </>
      ) : (
        <button
          type="button"
          className="text-[var(--text-tertiary)] hover:text-[var(--primary)] transition-colors flex items-center gap-1"
          onClick={(e) => { e.stopPropagation(); start(); }}
        >
          <Link size={11} />
          <span>Add URL</span>
        </button>
      )}
    </div>
  );
}

function TimeCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => { onSave(draft.trim()); setEditing(false); };

  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="time"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none text-[var(--text-primary)] tabular-nums"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      />
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)] inline-flex items-center gap-1"
      onClick={(e) => { e.stopPropagation(); start(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {value ? (
        <span className="flex items-center gap-1 tabular-nums text-[var(--text-primary)]">
          <Timer size={11} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
          {value}
        </span>
      ) : (
        <span className="text-[var(--text-tertiary)]">—</span>
      )}
    </div>
  );
}

function EmailCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => { onSave(draft.trim()); setEditing(false); };
  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);
  if (editing) {
    return (
      <input ref={inputRef} type="email" value={draft} onChange={(e) => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} />
    );
  }
  return (
    <div role="button" tabIndex={0} className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)]"
      onClick={(e) => { e.stopPropagation(); start(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      onPointerDown={(e) => e.stopPropagation()}>
      {value ? (
        <a href={`mailto:${value}`} onClick={(e) => e.stopPropagation()} className="text-[var(--primary)] underline underline-offset-2 hover:opacity-80 truncate block max-w-full">{value}</a>
      ) : <span className="text-[var(--text-tertiary)]">—</span>}
    </div>
  );
}

function PhoneCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => { onSave(draft.trim()); setEditing(false); };
  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);
  if (editing) {
    return (
      <input ref={inputRef} type="tel" value={draft} onChange={(e) => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} />
    );
  }
  return (
    <div role="button" tabIndex={0} className="editable-cell text-xs cursor-pointer hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)]"
      onClick={(e) => { e.stopPropagation(); start(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      onPointerDown={(e) => e.stopPropagation()}>
      {value ? (
        <a href={`tel:${value}`} onClick={(e) => e.stopPropagation()} className="text-[var(--primary)] underline underline-offset-2 hover:opacity-80">{value}</a>
      ) : <span className="text-[var(--text-tertiary)]">—</span>}
    </div>
  );
}

function RatingCell({ value, onSave, max = 5 }: { value: string; onSave: (val: string) => void; max?: number }) {
  const current = parseInt(value || '0', 10);
  const [hover, setHover] = useState(0);
  return (
    <div className="flex items-center gap-0.5" onPointerDown={(e) => e.stopPropagation()}>
      {Array.from({ length: max }, (_, i) => i + 1).map((star) => (
        <button key={star} type="button"
          className={`leading-none transition-transform hover:scale-110 ${star <= (hover || current) ? 'text-amber-400' : 'text-[var(--border-color)]'}`}
          onClick={(e) => { e.stopPropagation(); onSave(star === current ? '0' : String(star)); }}
          onMouseEnter={() => setHover(star)} onMouseLeave={() => setHover(0)}
          aria-label={`${star} star`}><Star size={15} fill="currentColor" strokeWidth={0} /></button>
      ))}
    </div>
  );
}

function ProgressCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const pct = Math.min(100, Math.max(0, parseInt(value || '0', 10)));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const start = () => { setDraft(String(pct)); setEditing(true); };
  const commit = () => {
    const v = Math.min(100, Math.max(0, parseInt(draft, 10) || 0));
    onSave(String(v)); setEditing(false);
  };
  useEffect(() => { if (editing) { inputRef.current?.select(); } }, [editing]);

  const updatePercentageFromEvent = (e: React.PointerEvent<HTMLDivElement> | PointerEvent) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const width = rect.width;
    const percentage = Math.min(100, Math.max(0, Math.round((x / width) * 100)));
    onSave(String(percentage));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (editing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    updatePercentageFromEvent(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      updatePercentageFromEvent(e);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const barColor = pct >= 100 ? '#22c55e' : pct >= 60 ? '#3b82f6' : pct >= 30 ? '#f59e0b' : '#94a3b8';

  return (
    <div className="flex items-center gap-2 w-full select-none" onPointerDown={(e) => e.stopPropagation()}>
      <div 
        ref={trackRef}
        className="flex-1 h-2 rounded-full bg-[var(--border-color)] overflow-hidden min-w-[40px] cursor-ew-resize relative group/progress-bar transition-[height] hover:h-2.5"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: barColor }} />
        <div className="absolute top-0 bottom-0 w-1 bg-white opacity-0 group-hover/progress-bar:opacity-40 transition-opacity" style={{ left: `${pct}%`, transform: 'translateX(-50%)' }} />
      </div>
      {editing ? (
        <input ref={inputRef} type="number" min={0} max={100} value={draft} onChange={(e) => setDraft(e.target.value)}
          onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
          className="w-10 text-xs text-right bg-transparent border-b border-[var(--primary)] outline-none tabular-nums text-[var(--text-primary)]"
          onClick={(e) => e.stopPropagation()} />
      ) : (
        <span role="button" tabIndex={0} className="text-[11px] tabular-nums text-[var(--text-secondary)] cursor-pointer hover:text-[var(--primary)] min-w-[28px] text-right"
          onClick={(e) => { e.stopPropagation(); start(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}>
          {pct}%
        </span>
      )}
    </div>
  );
}

function ColorLabelCell({ value, onSave }: { value: string; onSave: (val: string) => void }) {
  const [open, setOpen] = useState(false);
  const COLORS = ['#ef4444','#f97316','#eab308','#22c55e','#14b8a6','#3b82f6','#8b5cf6','#ec4899','#64748b','#000000',''];
  return (
    <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button"
        className="w-6 h-6 rounded-md border border-[var(--border-color)] flex items-center justify-center hover:opacity-80 transition-opacity"
        style={{ backgroundColor: value || 'transparent' }}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        aria-label="Pick color">
        {!value && <span className="text-[10px] text-[var(--text-tertiary)]">—</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute z-50 top-full left-0 mt-1 p-2 rounded-xl shadow-xl border border-[var(--border-color)] flex flex-wrap gap-1 w-[108px] mav-soft-popover">
            {COLORS.map((c) => (
              <button key={c || 'none'} type="button"
                className={`w-6 h-6 rounded-md border-2 transition-transform hover:scale-110 ${value === c ? 'border-[var(--primary)] scale-110' : 'border-transparent'}`}
                style={{ backgroundColor: c || 'transparent', outline: c ? 'none' : '1px dashed var(--border-color)' }}
                onClick={(e) => { e.stopPropagation(); onSave(c); setOpen(false); }}
                title={c || 'None'} />
            ))}
            <input type="color" value={value || '#ffffff'}
              onChange={(e) => { onSave(e.target.value); setOpen(false); }}
              className="w-6 h-6 rounded-md border border-[var(--border-color)] cursor-pointer p-0"
              title="Custom color" onClick={(e) => e.stopPropagation()} />
          </div>
        </>
      )}
    </div>
  );
}

function CurrencyCell({ value, onSave, format = 'currency_vnd' }: { value: string; onSave: (val: string) => void; format?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const start = () => { setDraft(value); setEditing(true); };
  const commit = () => { onSave(draft.trim()); setEditing(false); };
  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);

  const display = (() => {
    const num = parseFloat(value);
    if (isNaN(num)) return '';
    if (format === 'currency_usd') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(num);
    if (format === 'currency_vnd') return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', minimumFractionDigits: 0 }).format(num);
    if (format === 'percent') return `${num.toLocaleString()}%`;
    return num.toLocaleString();
  })();

  if (editing) {
    return (
      <input ref={inputRef} type="number" value={draft} onChange={(e) => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full text-xs text-right px-1 py-0.5 bg-transparent border-b border-[var(--primary)] outline-none tabular-nums text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} />
    );
  }
  return (
    <div role="button" tabIndex={0}
      className="editable-cell text-xs text-right cursor-pointer hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 outline-none focus:ring-1 focus:ring-[var(--primary)] tabular-nums"
      onClick={(e) => { e.stopPropagation(); start(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      onPointerDown={(e) => e.stopPropagation()}>
      {display || <span className="text-[var(--text-tertiary)]">—</span>}
    </div>
  );
}

function MultiSelectCell({
  value,
  onSave,
  options,
  onUpdateOptions,
}: {
  value: string;
  onSave: (val: string) => void;
  options: DropdownOption[];
  onUpdateOptions?: (opts: DropdownOption[]) => void;
}) {
  const selected: string[] = value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const toggle = (v: string) => {
    const next = selected.includes(v) ? selected.filter((s) => s !== v) : [...selected, v];
    onSave(next.join(','));
  };

  const filteredOptions = options.filter(opt => 
    opt.label.toLowerCase().includes(search.toLowerCase())
  );

  const exactMatch = options.some(opt => 
    opt.label.trim().toLowerCase() === search.trim().toLowerCase()
  );

  const showCreateButton = search.trim() !== '' && !exactMatch && onUpdateOptions;

  return (
    <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
      <div role="button" tabIndex={0}
        className="flex items-center flex-wrap gap-0.5 cursor-pointer min-h-[22px] hover:bg-[var(--primary-light)] rounded px-0.5 -mx-0.5 transition-colors"
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen((o) => !o); } }}>
        {selected.length === 0 ? (
          <span className="text-[11px] text-[var(--text-tertiary)]">—</span>
        ) : selected.map((v) => {
          const opt = options.find((o) => o.value === v);
          return (
            <span key={v} className="text-[10px] px-1.5 py-0.5 rounded-full font-medium text-white"
              style={{ backgroundColor: opt?.color || '#64748b' }}>
              {opt?.label || v}
            </span>
          );
        })}
      </div>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => { setOpen(false); setSearch(''); }} />
          <div className="absolute z-50 top-full left-0 mt-1 rounded-xl shadow-xl border border-[var(--border-color)] py-1.5 min-w-[180px] max-h-[250px] overflow-y-auto flex flex-col mav-soft-popover">
            <div className="px-2 py-1 border-b border-[var(--border-color)] mb-1 shrink-0">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search or create tag..."
                className="w-full text-xs px-2 py-1.5 rounded bg-[var(--sidebar-bg)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                autoFocus
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            
            <div className="overflow-y-auto flex-1 select-none">
              {filteredOptions.map((opt) => (
                <button key={opt.value} type="button"
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--sidebar-hover)] transition-colors text-left"
                  onClick={(e) => { e.stopPropagation(); toggle(opt.value); }}>
                  <span className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center shrink-0 ${selected.includes(opt.value) ? 'border-[var(--primary)] bg-[var(--primary)]' : 'border-[var(--border-color)]'}`}>
                    {selected.includes(opt.value) && <Check size={9} className="text-white" strokeWidth={3} />}
                  </span>
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                  <span className="text-xs text-[var(--text-primary)] truncate flex-1">{opt.label}</span>
                </button>
              ))}
              {showCreateButton && (
                <button
                  className="w-full px-3 py-1.5 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--primary)] font-medium border-t border-[var(--border-color)] mt-1 flex items-center gap-1.5 transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    const newOpt: DropdownOption = { value: search.trim(), label: search.trim(), color: getRandomColor() };
                    onUpdateOptions?.([...options, newOpt]);
                    const nextSelected = [...selected, search.trim()];
                    onSave(nextSelected.join(','));
                    setSearch('');
                  }}
                >
                  <Plus size={12} className="shrink-0" />
                  <span className="truncate">Create tag &quot;{search.trim()}&quot;</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function formatIsoTimestamp(iso: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yy} ${hh}:${min}`;
  } catch { return '—'; }
}

function formatReminderSummary(r: Reminder): { title: string; detail: string } {
  switch (r.type) {
    case 'absolute': {
      const parts = [r.date, r.time].filter(Boolean).join(' · ');
      return {
        title: 'At a specific time',
        detail: parts || '—',
      };
    }
    case 'relative': {
      const m = Number(r.offsetMinutes ?? 0);
      const abs = Math.abs(m);
      let unit = `${abs} min`;
      if (abs >= 1440 && abs % 1440 === 0) unit = `${abs / 1440} day${abs / 1440 !== 1 ? 's' : ''}`;
      else if (abs >= 60 && abs % 60 === 0) unit = `${abs / 60} hour${abs / 60 !== 1 ? 's' : ''}`;
      return {
        title: 'Before deadline',
        detail: m >= 0 ? `${unit} before` : `${unit} after`,
      };
    }
    case 'location': {
      const where = r.placeName || (r.lat != null && r.lng != null ? `${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}` : '—');
      const trig = r.trigger === 'leave' ? 'Leaving' : 'Arriving at';
      const radius = r.radiusMeters ? ` (${r.radiusMeters}m)` : '';
      return { title: 'Location', detail: `${trig} ${where}${radius}` };
    }
    case 'nagging': {
      const iv = r.intervalMinutes ?? 0;
      return {
        title: 'Nagging',
        detail: iv ? `Every ${iv} min until completed` : 'Every reminder cycle',
      };
    }
    default:
      return { title: String((r as Reminder).type), detail: '' };
  }
}

function ReminderProjectCell({
  reminders,
  onSaveReminders,
}: {
  reminders: Reminder[];
  onSaveReminders: (reminders: Reminder[]) => void | Promise<void>;
}) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<Reminder[]>(reminders);
  const savingRef = useRef(false);
  const [popover, setPopover] = useState<{ x: number; y: number } | null>(null);
  const [draftReminders, setDraftReminders] = useState<Reminder[]>(reminders);
  const [customAmount, setCustomAmount] = useState('2');
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days' | 'weeks'>('hours');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    draftRef.current = reminders;
    setDraftReminders(reminders);
  }, [reminders]);

  // Close popover on outside click / escape / scroll
  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-reminder-popover]')) return;
      if (anchorRef.current && anchorRef.current.contains(t)) return;
      setPopover(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPopover(null); };
    const onScroll = () => setPopover(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [popover]);

  const openPopoverFromElement = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const width = 300;
    const estHeight = 410;
    const x = Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 1024) - width - 8);
    const y = Math.min(rect.bottom + 4, (typeof window !== 'undefined' ? window.innerHeight : 768) - estHeight - 8);
    setPopover({ x, y });
  };

  const openPopover = (e: React.MouseEvent) => {
    e.stopPropagation();
    openPopoverFromElement(e.currentTarget as HTMLElement);
  };

  const presetOptions = [
    { label: 'Trước 10 phút', minutes: 10 },
    { label: 'Trước 30 phút', minutes: 30 },
    { label: 'Trước 1 tiếng', minutes: 60 },
    { label: 'Trước 3 tiếng', minutes: 180 },
    { label: 'Trước 1 ngày', minutes: 1440 },
    { label: 'Trước 1 tuần', minutes: 10080 },
  ];

  const relativeMinutes = (r: Reminder) => (r.type === 'relative' ? Number(r.offsetMinutes ?? 0) : null);
  const hasOffset = (minutes: number) => draftReminders.some((r) => relativeMinutes(r) === minutes && !r.isDismissed);

  const persistReminders = async (next: Reminder[]) => {
    if (savingRef.current) return;
    const previous = draftRef.current;
    savingRef.current = true;
    draftRef.current = next;
    setDraftReminders(next);
    setSaving(true);
    setSaveError('');
    try {
      await onSaveReminders(next);
    } catch (err) {
      draftRef.current = previous;
      setDraftReminders(previous);
      setSaveError(err instanceof Error ? err.message : 'Failed to save reminders');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const addRelativeReminder = async (minutes: number) => {
    if (savingRef.current || !Number.isFinite(minutes) || minutes <= 0) return;
    const current = draftRef.current;
    if (current.some((r) => relativeMinutes(r) === minutes && !r.isDismissed)) return;
    await persistReminders([
      ...current,
      { id: crypto.randomUUID(), type: 'relative' as const, offsetMinutes: minutes },
    ]);
  };

  const handleAddRelativeReminder = (minutes: number) => {
    void addRelativeReminder(minutes);
  };

  const removeReminder = async (id: string) => {
    if (savingRef.current) return;
    await persistReminders(draftRef.current.filter((r) => r.id !== id));
  };

  const addCustomReminder = () => {
    const amount = Math.max(1, Math.floor(Number(customAmount) || 0));
    if (!amount) return;
    const multiplier = customUnit === 'weeks' ? 10080 : customUnit === 'days' ? 1440 : customUnit === 'hours' ? 60 : 1;
    handleAddRelativeReminder(amount * multiplier);
  };

  const labelText = draftReminders.length > 0
    ? `${draftReminders.length} reminder${draftReminders.length !== 1 ? 's' : ''}`
    : 'Add';

  return (
    <>
      <div
        ref={anchorRef}
        className={`editable-cell text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
          draftReminders.length > 0
            ? 'text-[var(--primary)] font-medium'
            : 'text-[var(--text-tertiary)] hover:text-[var(--primary)]'
        }`}
        onClick={openPopover}
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={popover != null}
        aria-label={draftReminders.length > 0 ? labelText : 'Add reminder'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            openPopoverFromElement(e.currentTarget as HTMLElement);
          }
        }}
      >
        <Bell size={12} />
        <span>{labelText}</span>
      </div>

      {popover && typeof document !== 'undefined' && createPortal(
        <div
          data-reminder-popover
          role="menu"
          className="fixed z-[210] w-[300px] rounded-2xl border shadow-xl context-menu-appear mav-soft-popover"
          style={{
            left: popover.x,
            top: popover.y,
            background: 'var(--card-bg)',
            borderColor: 'var(--border-color)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
            <div className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Bell size={13} style={{ color: 'var(--primary)' }} />
              <span>Reminders</span>
            </div>
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-tertiary)' }}
              onClick={() => setPopover(null)}
              aria-label="Close"
            >
              <X size={13} />
            </button>
          </div>
          <div className="p-2">
            <div className="grid grid-cols-1 gap-1">
              {presetOptions.map((opt) => {
                const selected = hasOffset(opt.minutes);
                return (
                  <button
                    key={opt.minutes}
                    type="button"
                    role="menuitem"
                    disabled={saving}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--sidebar-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                    style={{ color: selected ? 'var(--primary)' : 'var(--text-primary)' }}
                    onClick={() => handleAddRelativeReminder(opt.minutes)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Clock size={12} className="shrink-0" style={{ color: selected ? 'var(--primary)' : 'var(--text-tertiary)' }} />
                      <span className="truncate">{opt.label}</span>
                    </span>
                    {selected && <Check size={13} className="shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="mt-2 rounded-lg border p-2" style={{ borderColor: 'var(--border-color)' }}>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  className="h-8 w-16 rounded-md border bg-[var(--background)] px-2 text-xs outline-none focus:ring-1 focus:ring-[var(--primary)]"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  aria-label="Custom reminder amount"
                  disabled={saving}
                />
                <select
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value as typeof customUnit)}
                  className="h-8 min-w-0 flex-1 rounded-md border bg-[var(--background)] px-2 text-xs outline-none focus:ring-1 focus:ring-[var(--primary)]"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  aria-label="Custom reminder unit"
                  disabled={saving}
                >
                  <option value="minutes">phút trước</option>
                  <option value="hours">tiếng trước</option>
                  <option value="days">ngày trước</option>
                  <option value="weeks">tuần trước</option>
                </select>
                <button
                  type="button"
                  disabled={saving}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--primary)] text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={addCustomReminder}
                  aria-label="Add custom reminder"
                >
                  <Plus size={14} />
                </button>
              </div>
              {(saving || saveError) && (
                <div className="mt-1.5 text-[11px]" style={{ color: saveError ? 'var(--danger)' : 'var(--text-tertiary)' }}>
                  {saveError || 'Saving...'}
                </div>
              )}
            </div>
          </div>
          <ul className="max-h-[260px] overflow-auto py-1">
            {draftReminders.map((r) => {
              const { title, detail } = formatReminderSummary(r);
              return (
                <li
                  key={r.id}
                  className="flex items-start gap-2 px-3 py-2 text-[12px]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <Clock size={12} className="mt-[2px] shrink-0" style={{ color: 'var(--text-tertiary)' }} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium leading-tight">{title}</div>
                    <div className="mt-0.5 text-[11px] leading-tight" style={{ color: 'var(--text-tertiary)' }}>
                      {detail || '—'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-tertiary)] hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => { void removeReminder(r.id); }}
                    aria-label="Remove reminder"
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}

const HEADER_ICONS: Partial<Record<string, LucideIcon>> = {
  task_number: Hash,
  title: FileText,
  priority: Flag,
  status: CircleDot,
  time_to_do: Clock,
  work_for: Building2,
  assignees: Users,
  notes: ClipboardList,
  start_datetime: CalendarClock,
  end_datetime: CalendarClock,
  estimate_deadline: CalendarClock,
  end_date: Calendar,
  overdue: AlertTriangle,
  documents: Files,
  result: Trophy,
  external_links: Link2,
  created_at: CalendarClock,
  updated_at: CalendarClock,
};

function ColumnHeaderContent({ column }: { column: ColumnConfig }) {
  const Icon = HEADER_ICONS[column.key];
  if (column.key === 'task_number' && Icon) {
    return (
      <span className="inline-flex items-center justify-center text-[var(--text-tertiary)]" title="Task number">
        <Icon size={14} strokeWidth={2} className="shrink-0" aria-hidden />
        <span className="sr-only">{column.label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      {Icon && (
        <Icon size={14} strokeWidth={2} className="text-[var(--text-tertiary)] shrink-0" aria-hidden />
      )}
      <span className="truncate">{column.label}</span>
    </span>
  );
}

function headerAlignClass(key: string): string {
  return key === 'task_number' ? 'text-center' : 'text-left';
}

function bodyAlignClass(key: string): string {
  return key === 'task_number' ? 'text-center' : '';
}

function ResizableHeader({
  column,
  onResize,
  stickyLeft,
  onContextMenu,
  isDragTarget,
  isDragSource,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  headerExtra,
  isEditingName,
  editingNameValue,
  onEditingNameChange,
  onCommitRename,
  onCancelRename,
  onDoubleClick,
  sortDir,
  onSort,
}: {
  column: ColumnConfig;
  onResize: (key: string, width: number) => void;
  stickyLeft?: number;
  onContextMenu?: (e: React.MouseEvent) => void;
  isDragTarget?: boolean;
  isDragSource?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  /** e.g. AI button on Time to do column */
  headerExtra?: React.ReactNode;
  isEditingName?: boolean;
  editingNameValue?: string;
  onEditingNameChange?: (val: string) => void;
  onCommitRename?: () => void;
  onCancelRename?: () => void;
  onDoubleClick?: () => void;
  sortDir?: 'asc' | 'desc' | null;
  onSort?: () => void;
}) {
  const startX = useRef(0);
  const startWidth = useRef(0);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      startX.current = e.clientX;
      startWidth.current = column.width;

      const handleMouseMove = (e: MouseEvent) => {
        const diff = e.clientX - startX.current;
        const newWidth = Math.max(50, startWidth.current + diff);
        onResize(column.key, newWidth);
      };

      const handleMouseUp = () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [column, onResize]
  );

  const isSticky = stickyLeft !== undefined;
  const canDrag = column.key !== 'task_number';

  return (
    <th
      className={`relative bg-[var(--card-bg-solid)] px-2 py-2 text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap select-none ${headerAlignClass(column.key)} ${isSticky ? 'sticky z-20' : ''} ${isDragTarget ? 'ring-2 ring-[var(--primary)] ring-inset' : ''} ${isDragSource ? 'opacity-40' : ''}`}
      style={{ width: column.width, minWidth: column.width, ...(isSticky ? { left: stickyLeft } : {}) }}
      onContextMenu={onContextMenu}
      draggable={canDrag && !isEditingName}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onDoubleClick={onDoubleClick}
    >
      <div className="flex items-center gap-1 min-w-0 w-full">
        {isEditingName ? (
          <input
            autoFocus
            value={editingNameValue}
            onChange={(e) => onEditingNameChange?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); onCommitRename?.(); }
              if (e.key === 'Escape') onCancelRename?.();
            }}
            onBlur={onCommitRename}
            className="w-full bg-[var(--background)] border border-[var(--primary)] focus:outline-none px-1.5 py-0.5 rounded text-xs text-[var(--text-primary)] min-w-[50px] shadow-sm"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
          />
        ) : (
          <div
            className={`flex items-center gap-1 min-w-0 flex-1 ${onSort ? 'cursor-pointer group/sort select-none' : ''}`}
            onClick={onSort}
            title={onSort ? (sortDir === 'asc' ? 'Sort descending' : sortDir === 'desc' ? 'Clear sort' : 'Sort ascending') : undefined}
          >
            <ColumnHeaderContent column={column} />
            {onSort && (
              <span className={`shrink-0 transition-opacity ${sortDir ? 'opacity-100' : 'opacity-0 group-hover/sort:opacity-60'}`}>
                {sortDir === 'asc' ? <ArrowUp size={11} /> : sortDir === 'desc' ? <ArrowDown size={11} /> : <ArrowUp size={11} className="text-[var(--text-tertiary)]" />}
              </span>
            )}
            {headerExtra}
          </div>
        )}
      </div>
      {column.resizable && !isEditingName && (
        <div className="resize-handle" onMouseDown={handleMouseDown} />
      )}
    </th>
  );
}

function ContextMenu({
  state,
  onClose,
  onCopy,
  onOpen,
  onEdit,
  onDelete,
  onAddSubtask,
}: {
  state: ContextMenuState;
  onClose: () => void;
  onCopy: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddSubtask?: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!state) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [state, onClose]);

  if (!state) return null;

  const menuItems = [
    { label: 'Copy', icon: <Copy size={13} />, action: onCopy, className: '' },
    { label: 'Open', icon: <ExternalLink size={13} />, action: onOpen, className: '' },
    { label: 'Edit', icon: <Pencil size={13} />, action: onEdit, className: '' },
    ...(onAddSubtask ? [{ label: 'Add Subtask', icon: <Plus size={13} />, action: onAddSubtask, className: '' }] : []),
    { label: 'Delete', icon: <Trash2 size={13} />, action: onDelete, className: 'text-[var(--danger)] hover:!bg-[var(--danger-light)]' },
  ];

  const menuX = Math.min(state.x, (typeof window !== 'undefined' ? window.innerWidth : 800) - 180);
  const menuY = Math.min(state.y, (typeof window !== 'undefined' ? window.innerHeight : 600) - 200);

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-[100] rounded-xl shadow-xl border border-[var(--border-color)] py-1 min-w-[160px] context-menu-appear mav-soft-popover"
      style={{ left: menuX, top: menuY }}
    >
      {menuItems.map((item) => (
        <button
          key={item.label}
          className={`w-full px-3 py-2 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center gap-2.5 text-[var(--text-primary)] transition-colors ${item.className}`}
          onClick={() => {
            item.action();
            onClose();
          }}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>,
    document.body
  );
}

const _PTT_API = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';
async function pttFetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${_PTT_API}${path}`, { headers: { 'Content-Type': 'application/json' }, credentials: 'include', ...opts });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

function AggregationFooter({ tasks, visibleCols, checkboxW }: {
  tasks: Task[];
  visibleCols: ColumnConfig[];
  checkboxW: number;
}) {
  const aggregate = (col: ColumnConfig): { label: string; value: string } | null => {
    const numericKeys = new Set(['time_to_do']);
    const dt = col.dataType;

    if (col.key === 'task_number') return { label: 'Count', value: String(tasks.length) };
    if (col.key === 'title') return { label: 'Count', value: String(tasks.length) };

    // Number-like native fields
    if (col.key === 'time_to_do' || numericKeys.has(col.key)) {
      let sum = 0;
      for (const t of tasks) {
        const raw = String(t[col.key as keyof Task] ?? '');
        const m = raw.match(/(\d+(?:\.\d+)?)\s*h/i);
        if (m) sum += parseFloat(m[1]);
      }
      return sum > 0 ? { label: 'Sum', value: `${sum.toFixed(1)}h` } : null;
    }

    // Custom numeric columns
    if (col.isCustom || col.key.startsWith('custom:')) {
      if (dt === 'number' || dt === 'currency') {
        const uuid = col.key.replace(/^custom:/, '');
        let sum = 0; let count = 0;
        for (const t of tasks) {
          const v = parseFloat(t.custom_fields?.[uuid] ?? '');
          if (!isNaN(v)) { sum += v; count++; }
        }
        if (count === 0) return null;
        const fmt = dt === 'currency'
          ? (col.numberFormat === 'currency_usd'
            ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(sum)
            : new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', minimumFractionDigits: 0 }).format(sum))
          : sum.toLocaleString();
        return { label: 'Sum', value: fmt };
      }
      if (dt === 'progress') {
        const uuid = col.key.replace(/^custom:/, '');
        const vals = tasks.map(t => parseInt(t.custom_fields?.[uuid] ?? '0', 10)).filter(v => !isNaN(v));
        if (vals.length === 0) return null;
        const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
        return { label: 'Avg', value: `${avg}%` };
      }
      if (dt === 'rating') {
        const uuid = col.key.replace(/^custom:/, '');
        const vals = tasks.map(t => parseFloat(t.custom_fields?.[uuid] ?? '0')).filter(v => v > 0);
        if (vals.length === 0) return null;
        const avg = (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1);
        return { label: 'Avg', value: avg };
      }
      if (dt === 'checkbox') {
        const uuid = col.key.replace(/^custom:/, '');
        const checked = tasks.filter(t => t.custom_fields?.[uuid] === 'true').length;
        return { label: 'Checked', value: `${checked}/${tasks.length}` };
      }
    }
    return null;
  };

  const anyAgg = visibleCols.some((c) => aggregate(c) !== null);
  if (!anyAgg) return null;

  return (
    <tr className="bg-[var(--bg-secondary)] border-t-2 border-[var(--border-color)]">
      <td style={{ minWidth: checkboxW, width: checkboxW }} className="border-r border-[var(--border-color)]" />
      {visibleCols.map((col) => {
        const agg = aggregate(col);
        return (
          <td
            key={col.key}
            className="px-2 py-1.5 border-r border-[var(--border-color)] text-right"
            style={{ width: col.width, minWidth: col.width }}
          >
            {agg ? (
              <div className="flex items-center justify-end gap-1">
                <span className="text-[9px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">{agg.label}</span>
                <span className="text-[11px] font-semibold tabular-nums text-[var(--text-primary)]">{agg.value}</span>
              </div>
            ) : null}
          </td>
        );
      })}
      <td className="border-r border-[var(--border-color)]" style={{ width: 80, minWidth: 80 }} />
    </tr>
  );
}

const DEFAULT_KANBAN_COLS = [
  { key: 'Todo', label: 'Todo' },
  { key: 'In process', label: 'In Process' },
  { key: 'Stalled', label: 'Stalled' },
  { key: 'Completed', label: 'Completed' },
];

function kanbanLocalKey(userId?: string) {
  return userId ? `${userId}:mavernote_kanban_columns` : 'mavernote_kanban_columns';
}

export default function ProjectTaskTable({
  tasks,
  onUpdateTask,
  onDeleteTask,
  onBulkDeleteTasks,
  columns,
  onColumnsChange,
  rowHeight,
  projectNames,
  focusTaskId,
  onOpenDetail,
  onAddRecordBelow,
  onUpdateCustomField,
  onAddRecord,
  assignableUsers = [],
  scrollMode = 'fill',
  onAddSubtask,
  onReorderTasks,
  workspaceId,
  userId,
  sort,
  onSortChange,
}: ProjectTaskTableProps) {
  const [kanbanCols, setKanbanCols] = useState<{ key: string; label: string }[]>(DEFAULT_KANBAN_COLS);

  useEffect(() => {
    const lsKey = kanbanLocalKey(userId);
    if (!workspaceId) {
      const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
      if (saved) { try { setKanbanCols(JSON.parse(saved)); } catch {} }
      return;
    }
    pttFetch<{ value: typeof DEFAULT_KANBAN_COLS | null }>(`/workspaces/${workspaceId}/settings/kanban_columns`)
      .then(r => { if (r.value && Array.isArray(r.value)) setKanbanCols(r.value); })
      .catch(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
        if (saved) { try { setKanbanCols(JSON.parse(saved)); } catch {} }
      });
  }, [workspaceId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusOptions = kanbanCols.map(c => ({ value: c.key, label: c.label }));
  const getStatusLabel = (key: string) => kanbanCols.find(c => c.key === key)?.label || key;

  const handleAddStatus = () => {
    const name = prompt('Enter new status name:');
    if (!name || !name.trim()) return;
    const newCol = { key: `Custom-${Date.now()}`, label: name.trim() };
    const nextCols = [...kanbanCols, newCol];
    setKanbanCols(nextCols);
    if (workspaceId) {
      pttFetch(`/workspaces/${workspaceId}/settings/kanban_columns`, { method: 'PUT', body: JSON.stringify({ value: nextCols }) }).catch(() => {});
    } else {
      localStorage.setItem(kanbanLocalKey(userId), JSON.stringify(nextCols));
    }
  };

  const visibleCols = columns.filter((c) => c.visible);
  const rowPadding = rowHeight === 'compact' ? 'py-1' : rowHeight === 'comfortable' ? 'py-3' : 'py-2';
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const lastRowPointerRef = useRef<string | null>(null);

  // ── Checkbox selection ──
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [aiTimeLoading, setAiTimeLoading] = useState(false);
  const [aiTimeError, setAiTimeError] = useState<string | null>(null);
  const allSelected = tasks.length > 0 && selectedIds.size === tasks.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < tasks.length;

  const handleAiSuggestTime = useCallback(async () => {
    if (!workspaceId) return;
    setAiTimeError(null);
    const scopeTasks =
      selectedIds.size > 0
        ? tasks.filter((t) => selectedIds.has(t.id))
        : tasks;
    const ids = scopeTasks.map((t) => t.id);
    if (ids.length === 0) {
      setAiTimeError('No tasks to suggest — add tasks to this table first.');
      return;
    }
    setAiTimeLoading(true);
    try {
      const out = await api.ai.suggestTaskSchedules(workspaceId, ids);
      if (!out.ok) {
        setAiTimeError(out.error || 'AI suggestion failed');
        return;
      }
      for (const t of out.tasks || []) {
        onUpdateTask(t.id, t);
      }
      if (out.errors?.length) {
        setAiTimeError(`Some tasks failed to update (${out.errors.length}). Others were saved.`);
      }
    } catch (e) {
      setAiTimeError(e instanceof Error ? e.message : 'Network error');
    } finally {
      setAiTimeLoading(false);
    }
  }, [workspaceId, tasks, selectedIds, onUpdateTask]);

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(tasks.map((t) => t.id)));
  };

  // ── Subtask hierarchy: expand/collapse ──
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());
  const toggleCollapse = useCallback((parentId: string) => {
    setCollapsedParents(prev => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }, []);

  // ── Row drag-and-drop ──
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);
  const [dropAboveRow, setDropAboveRow] = useState(true);

  // Build parent→children map and produce a display-ordered flat list
  const { displayTasks, childrenMap, depthMap, lastChildSet, parentChainMap } = (() => {
    const cMap = new Map<string, Task[]>();
    const dMap = new Map<string, number>();
    const lastSet = new Set<string>();
    const chainMap = new Map<string, string[]>();
    const topLevel: Task[] = [];
    for (const t of tasks) {
      if (t.parent_task_id) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    // Sort top-level and each children list by sort_order (then task_number as tiebreak)
    topLevel.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.task_number ?? 0) - (b.task_number ?? 0));
    cMap.forEach((siblings) => {
      siblings.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.task_number ?? 0) - (b.task_number ?? 0));
    });
    const ordered: Task[] = [];
    const walk = (list: Task[], depth: number, chain: string[]) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        dMap.set(t.id, depth);
        chainMap.set(t.id, chain);
        if (i === list.length - 1) lastSet.add(t.id);
        ordered.push(t);
        if (!collapsedParents.has(t.id)) {
          const kids = cMap.get(t.id);
          if (kids) walk(kids, depth + 1, [...chain, t.id]);
        }
      }
    };
    walk(topLevel, 0, []);
    return { displayTasks: ordered, childrenMap: cMap, depthMap: dMap, lastChildSet: lastSet, parentChainMap: chainMap };
  })();

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkDelete = () => {
    if (onBulkDeleteTasks) {
      onBulkDeleteTasks(Array.from(selectedIds));
    } else {
      selectedIds.forEach((id) => onDeleteTask(id));
    }
    setSelectedIds(new Set());
    setShowBulkConfirm(false);
  };

  const handleSingleCheckedDelete = (id: string) => {
    onDeleteTask(id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // ── Column header context menu ──
  const [colContextMenu, setColContextMenu] = useState<ColContextMenuState>(null);
  const [editingColName, setEditingColName] = useState<{ key: string; label: string } | null>(null);
  const [editingColType, setEditingColType] = useState<{ key: string; currentType: ColumnDataType } | null>(null);
  const editColNameRef = useRef<HTMLInputElement>(null);

  const handleUpdateColumnOptions = useCallback((colKey: string, nextOptions: DropdownOption[]) => {
    onColumnsChange(
      columns.map((c) =>
        c.key === colKey
          ? { ...c, dropdownOptions: nextOptions, multiSelectOptions: nextOptions }
          : c
      )
    );
  }, [columns, onColumnsChange]);

  const handleColContextMenu = (e: React.MouseEvent, col: ColumnConfig) => {
    e.preventDefault();
    const protectedKeys = ['task_number', 'title'];
    setColContextMenu({
      x: e.clientX,
      y: e.clientY,
      colKey: col.key,
      colLabel: col.label,
      isCustom: !!col.isCustom,
      canDelete: !protectedKeys.includes(col.key),
    });
  };

  const commitColRename = () => {
    if (!editingColName) return;
    const trimmed = editingColName.label.trim();
    if (trimmed) {
      onColumnsChange(columns.map((c) => (c.key === editingColName.key ? { ...c, label: trimmed } : c)));
    }
    setEditingColName(null);
  };

  const commitColTypeChange = (newType: ColumnDataType) => {
    if (!editingColType) return;
    onColumnsChange(columns.map((c) => (c.key === editingColType.key ? { ...c, dataType: newType } : c)));
    setEditingColType(null);
  };

  const deleteColumn = (key: string) => {
    onColumnsChange(columns.filter((c) => c.key !== key));
    setColContextMenu(null);
  };

  // ── Column drag-and-drop ──
  const [dragColKey, setDragColKey] = useState<string | null>(null);
  const [dragOverColKey, setDragOverColKey] = useState<string | null>(null);
  const dragStartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDraggingCol = useRef(false);

  const handleColDragStart = (e: React.DragEvent, colKey: string) => {
    if (colKey === 'task_number') { e.preventDefault(); return; }
    isDraggingCol.current = true;
    setDragColKey(colKey);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', colKey);
  };

  const handleColDragOver = (e: React.DragEvent, colKey: string) => {
    if (!isDraggingCol.current) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverColKey(colKey);
  };

  const handleColDrop = (e: React.DragEvent, targetKey: string) => {
    e.preventDefault();
    if (!dragColKey || dragColKey === targetKey) {
      setDragColKey(null);
      setDragOverColKey(null);
      isDraggingCol.current = false;
      return;
    }
    const fromIdx = columns.findIndex((c) => c.key === dragColKey);
    const toIdx = columns.findIndex((c) => c.key === targetKey);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...columns];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onColumnsChange(next);
    setDragColKey(null);
    setDragOverColKey(null);
    isDraggingCol.current = false;
  };

  const handleColDragEnd = () => {
    setDragColKey(null);
    setDragOverColKey(null);
    isDraggingCol.current = false;
  };

  const [showAddColMenu, setShowAddColMenu] = useState(false);
  const [addColStep, setAddColStep] = useState<'type' | 'name' | 'dropdown-setup'>('type');
  const [addColType, setAddColType] = useState<ColumnDataType>('text');
  const [addColLabel, setAddColLabel] = useState('');
  const [dropdownItems, setDropdownItems] = useState<DropdownOption[]>([{ value: 'Option 1', label: 'Option 1', color: '#3b82f6' }]);
  const [newDropdownLabel, setNewDropdownLabel] = useState('');
  const [newDropdownColor, setNewDropdownColor] = useState('#3b82f6');
  const addColBtnRef = useRef<HTMLButtonElement>(null);

  const DROPDOWN_COLORS = ['#3b82f6','#22c55e','#ef4444','#f59e0b','#a855f7','#06b6d4','#ec4899','#64748b','#f97316','#14b8a6'];

  const resetAddCol = () => {
    setShowAddColMenu(false);
    setAddColStep('type');
    setAddColType('text');
    setAddColLabel('');
    setDropdownItems([{ value: 'Option 1', label: 'Option 1', color: '#3b82f6' }]);
    setNewDropdownLabel('');
  };

  const commitAddCol = () => {
    const label = addColLabel.trim();
    if (!label) return;
    const uuid = crypto.randomUUID();
    const key = `custom:${uuid}`;
    const col: ColumnConfig = { key, label, width: 140, visible: true, resizable: true, isCustom: true, dataType: addColType };
    if (addColType === 'dropdown') {
      col.dropdownOptions = dropdownItems.filter((d) => d.label.trim());
    }
    if (addColType === 'multi_select') {
      col.multiSelectOptions = dropdownItems.filter((d) => d.label.trim());
      col.width = 160;
    }
    if (addColType === 'currency') {
      col.numberFormat = 'currency_vnd';
      col.width = 130;
    }
    if (addColType === 'rating') {
      col.ratingMax = 5;
      col.width = 100;
    }
    if (addColType === 'progress') {
      col.width = 120;
    }
    onColumnsChange([...columns, col]);
    resetAddCol();
  };

  const addDropdownItem = () => {
    const lbl = newDropdownLabel.trim();
    if (!lbl) return;
    setDropdownItems([...dropdownItems, { value: lbl, label: lbl, color: newDropdownColor }]);
    setNewDropdownLabel('');
  };

  useEffect(() => {
    if (!onAddRecordBelow) return;
    const clearIfOutside = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('table.project-task')) lastRowPointerRef.current = null;
    };
    document.addEventListener('pointerdown', clearIfOutside);
    return () => document.removeEventListener('pointerdown', clearIfOutside);
  }, [onAddRecordBelow]);

  useEffect(() => {
    if (!onAddRecordBelow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.defaultPrevented) return;
      const el = document.activeElement as HTMLElement | null;
      if (!el) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.tagName === 'BUTTON')
        return;
      if (el.closest('[role="dialog"]')) return;
      if (el.getAttribute('role') === 'button') return;
      const taskId = lastRowPointerRef.current;
      if (!taskId) return;
      e.preventDefault();
      void onAddRecordBelow(taskId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAddRecordBelow]);

  const handleResize = (key: string, width: number) => {
    onColumnsChange(columns.map((c) => (c.key === key ? { ...c, width } : c)));
  };

  const handleContextMenu = (e: React.MouseEvent, task: Task) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      taskId: task.id,
      taskTitle: task.title,
    });
  };

  const renderCell = (task: Task, col: ColumnConfig) => {
    switch (col.key) {
      case 'task_number':
        return (
          <span className="block w-full text-center text-xs text-[var(--text-tertiary)] tabular-nums">
            {task.task_number}
          </span>
        );
      case 'title': {
        const depth = depthMap.get(task.id) ?? 0;
        const hasChildren = childrenMap.has(task.id);
        const isCollapsed = collapsedParents.has(task.id);
        const chain = parentChainMap.get(task.id) ?? [];
        // Build tree guide types for each depth level
        const guides: ('line' | 'last' | 'branch' | 'none')[] = [];
        for (let i = 0; i < depth; i++) {
          if (i === depth - 1) {
            guides.push(lastChildSet.has(task.id) ? 'last' : 'branch');
          } else {
            guides.push(lastChildSet.has(chain[i + 1]) ? 'none' : 'line');
          }
        }
        return (
          <div className="flex items-stretch">
            {guides.map((g, i) => (
              <div key={i} className="tree-guide">
                {g === 'line' && <div className="tree-vline" />}
                {g === 'branch' && <><div className="tree-tee-top" /><div className="tree-tee-bend" /><div className="tree-tee-bottom" /></>}
                {g === 'last' && <><div className="tree-elbow-top" /><div className="tree-elbow-bend" /></>}
              </div>
            ))}
            <div className="flex items-center flex-1 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  className="shrink-0 w-5 h-5 flex items-center justify-center rounded hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)] mr-0.5 transition-transform"
                  onClick={() => toggleCollapse(task.id)}
                  aria-label={isCollapsed ? 'Expand subtasks' : 'Collapse subtasks'}
                >
                  <ChevronRight
                    size={14}
                    className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`}
                  />
                </button>
              ) : depth > 0 ? (
                <span className="shrink-0 w-5 mr-0.5" />
              ) : null}
              <div className="flex-1 min-w-0">
                <EditableCell
                  value={task.title}
                  onSave={(val) => onUpdateTask(task.id, { title: val })}
                  onContextMenu={(e) => handleContextMenu(e, task)}
                />
              </div>
            </div>
          </div>
        );
      }
      case 'priority':
        return (
          <SelectCell
            value={task.priority}
            options={PRIORITY_OPTIONS}
            onSave={(val) => onUpdateTask(task.id, { priority: val as Task['priority'] })}
            renderBadge={(val) => <PriorityBadge priority={val} />}
          />
        );
      case 'status':
        return (
          <SelectCell
            value={task.status}
            options={statusOptions}
            onSave={(val) => onUpdateTask(task.id, { status: val })}
            renderBadge={(v) => <StatusBadge status={getStatusLabel(v)} />}
            onAddOption={handleAddStatus}
          />
        );
      case 'time_to_do':
        return (
          <TimeToDoCell
            value={task.time_to_do}
            onSave={(val) => onUpdateTask(task.id, { time_to_do: val })}
          />
        );
      case 'work_for':
        return (
          <WorkForCell
            value={task.work_for}
            projectNames={projectNames}
            onSave={(val) => onUpdateTask(task.id, { work_for: val })}
          />
        );
      case 'assignees':
        return assignableUsers.length > 0 ? (
          <AssigneesCell
            task={task}
            assignableUsers={assignableUsers}
            onUpdateTask={onUpdateTask}
          />
        ) : (
          <EditableCell
            value={task.assignees ?? ''}
            onSave={(val) => onUpdateTask(task.id, { assignees: val })}
          />
        );
      case 'notes':
        return (
          <EditableCell
            value={task.notes}
            onSave={(val) => onUpdateTask(task.id, { notes: val })}
          />
        );
      case 'start_datetime':
      case 'start_date': // legacy key compat
        return (
          <DateTimePickerCell
            value={task.start_datetime || task.start_date}
            onSave={(val) => onUpdateTask(task.id, { start_datetime: val })}
            isCompleted={task.status === 'Completed'}
            endDatetimeStr={task.end_datetime || task.end_time}
          />
        );
      case 'end_datetime':
      case 'end_time': // legacy key compat
        return (
          <DateTimePickerCell
            value={task.end_datetime || task.end_time}
            onSave={(val) => onUpdateTask(task.id, { end_datetime: val })}
            isCompleted={task.status === 'Completed'}
            endDatetimeStr={task.end_datetime || task.end_time}
          />
        );
      case 'estimate_deadline':
        return (
          <DatePickerCell
            value={task.estimate_deadline}
            onSave={(val) => onUpdateTask(task.id, { estimate_deadline: val })}
          />
        );
      case 'end_date':
        return (
          <DatePickerCell
            value={task.end_date}
            onSave={(val) => onUpdateTask(task.id, { end_date: val })}
          />
        );
      case 'overdue': {
        const isCompleted = task.status === 'Completed';
        // Parse end_datetime ("DD/MM/YYYY HH:mm") if available, else fall back to end_date
        const endDtStr = (task.end_datetime || '').trim();
        let endMs: number | null = null;
        if (endDtStr) {
          const [datePart, timePart] = endDtStr.split(' ');
          const d = parseTaskDate(datePart);
          if (d) {
            if (timePart) {
              const [hh, mm] = timePart.split(':').map(Number);
              d.setHours(hh || 0, mm || 0, 0, 0);
            } else {
              d.setHours(23, 59, 59, 999);
            }
            endMs = d.getTime();
          }
        } else {
          const d = parseTaskDate(task.end_date || '');
          if (d) { d.setHours(23, 59, 59, 999); endMs = d.getTime(); }
        }
        if (isCompleted || endMs === null) {
          return <div className="text-xs px-2 conditional-normal">Normal</div>;
        }
        const now = Date.now();
        const diffMs = endMs - now;
        const diffDays = diffMs / 86_400_000;
        if (diffMs < 0) {
          const daysLate = Math.ceil(Math.abs(diffDays));
          return (
            <div className="text-xs px-2 conditional-overdue flex items-center gap-1">
              <AlertTriangle size={11} aria-hidden />
              {daysLate} day{daysLate !== 1 ? 's' : ''} overdue
            </div>
          );
        }
        if (diffMs < 3 * 3600 * 1000) {
          return (
            <div className="text-xs px-2 font-semibold flex items-center gap-1" style={{ color: 'var(--error)' }}>
              <AlertTriangle size={11} aria-hidden />
              {Math.ceil(diffMs / 60000)} min left
            </div>
          );
        }
        // 3h – 24h: still today
        if (diffDays < 1) {
          return <div className="text-xs px-2 font-semibold" style={{ color: 'var(--error)' }}>Due today</div>;
        }
        // 1-2 days
        if (diffDays <= 2) {
          return <div className="text-xs px-2 font-semibold" style={{ color: 'var(--error)' }}>{Math.ceil(diffDays)} day{Math.ceil(diffDays) !== 1 ? 's' : ''} left</div>;
        }
        if (diffDays <= 4) {
          return <div className="text-xs px-2 font-medium" style={{ color: 'var(--warning, #f59e0b)' }}>{Math.ceil(diffDays)} day{Math.ceil(diffDays) !== 1 ? 's' : ''} left</div>;
        }
        if (diffDays <= 7) {
          return <div className="text-xs px-2" style={{ color: 'var(--warning, #f59e0b)' }}>{Math.ceil(diffDays)} day{Math.ceil(diffDays) !== 1 ? 's' : ''} left</div>;
        }
        return <div className="text-xs px-2 conditional-normal">Normal</div>;
      }
      case 'documents':
        return (
          <EditableCell
            value={task.documents}
            onSave={(val) => onUpdateTask(task.id, { documents: val })}
          />
        );
      case 'result':
        return (
          <EditableCell
            value={task.result}
            onSave={(val) => onUpdateTask(task.id, { result: val })}
          />
        );
      case 'external_links':
        return (
          <EditableCell
            value={task.external_links}
            onSave={(val) => onUpdateTask(task.id, { external_links: val })}
          />
        );
      case 'reminders':
        return (
          <ReminderProjectCell
            reminders={task.reminders || []}
            onSaveReminders={(nextReminders) => onUpdateTask(task.id, { reminders: nextReminders })}
          />
        );
      case 'created_at':
        return (
          <span className="text-xs tabular-nums text-[var(--text-secondary)]">
            {formatIsoTimestamp(task.created_at)}
          </span>
        );
      case 'updated_at':
        return (
          <span className="text-xs tabular-nums text-[var(--text-secondary)]">
            {formatIsoTimestamp(task.updated_at)}
          </span>
        );
      default: {
        if (col.isCustom || col.key.startsWith('custom:')) {
          const uuid = col.key.replace(/^custom:/, '');
          const val = task.custom_fields?.[uuid] ?? '';
          const dt = col.dataType ?? 'text';

          if (dt === 'time_estimate') {
            return <TimeToDoCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'date') {
            return <DatePickerCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'time') {
            return <TimeCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'dropdown' && col.dropdownOptions) {
            return (
              <CustomDropdownCell
                value={val}
                options={col.dropdownOptions}
                onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)}
                onUpdateOptions={(opts) => handleUpdateColumnOptions(col.key, opts)}
              />
            );
          }
          if (dt === 'number') {
            return <NumberCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'checkbox') {
            return <CheckboxCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'url') {
            return <UrlCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'email') {
            return <EmailCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'phone') {
            return <PhoneCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'rating') {
            return <RatingCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} max={col.ratingMax ?? 5} />;
          }
          if (dt === 'progress') {
            return <ProgressCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'color_label') {
            return <ColorLabelCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} />;
          }
          if (dt === 'currency') {
            return <CurrencyCell value={val} onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)} format={col.numberFormat ?? 'currency_vnd'} />;
          }
          if (dt === 'multi_select') {
            const opts = col.multiSelectOptions ?? col.dropdownOptions ?? [];
            return (
              <MultiSelectCell
                value={val}
                options={opts}
                onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)}
                onUpdateOptions={(opts) => handleUpdateColumnOptions(col.key, opts)}
              />
            );
          }
          return (
            <EditableCell
              value={val}
              onSave={(v) => onUpdateCustomField?.(task.id, col.key, v)}
            />
          );
        }
        return null;
      }
    }
  };

  const titleCol = visibleCols.find((c) => c.key === 'title');
  const checkboxW = 34;
  const titleW = titleCol?.width ?? 280;
  const frozenLeftForTitle = checkboxW;

  return (
    <div className={scrollMode === 'content' ? 'project-table-shell overflow-x-auto rounded-2xl' : 'project-table-shell flex-1 overflow-auto pb-28'}>
      {/* Bulk selection bar */}
      {selectedIds.size > 0 && (
        <div className="mav-selection-bar flex items-center gap-3 px-4 py-2 sticky top-0 z-30">
          <span className="text-xs font-medium text-[var(--primary)]">
            {selectedIds.size} {selectedIds.size === 1 ? 'record' : 'records'} selected
          </span>
          <button
            type="button"
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[var(--success,#22c55e)] bg-[var(--background)] border border-[var(--success-light,#bbf7d0)] rounded-lg hover:bg-[var(--success-light,#bbf7d0)] transition-colors"
            onClick={() => {
              selectedIds.forEach((id) => onUpdateTask(id, { status: 'Completed' }));
              setSelectedIds(new Set());
            }}
          >
            <Check size={12} aria-hidden />
            Mark completed
          </button>
          <button
            type="button"
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[var(--danger)] bg-[var(--background)] border border-[var(--danger-light)] rounded-lg hover:bg-[var(--danger-light)] transition-colors"
            onClick={() => setShowBulkConfirm(true)}
          >
            <Trash2 size={12} />
            Delete selected
          </button>
          <button
            type="button"
            className="text-xs text-[var(--text-secondary)] hover:underline"
            onClick={() => setSelectedIds(new Set())}
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Bulk delete confirmation modal */}
      {showBulkConfirm && createPortal(
        <div
          className="fixed inset-0 z-[200] overflow-y-auto overscroll-contain"
          style={{ background: 'var(--modal-overlay)' }}
          onClick={() => setShowBulkConfirm(false)}
        >
          <div className="flex min-h-full items-center justify-center px-4 py-4">
            <div
              role="alertdialog"
              aria-modal="true"
              className="w-full max-w-[400px] rounded-2xl border border-[var(--border-color)] shadow-2xl modal-dialog-animate glass-surface-strong overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-[var(--danger-light)]">
                    <Trash2 size={20} className="text-[var(--danger)]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">Delete {selectedIds.size} {selectedIds.size === 1 ? 'record' : 'records'}?</h3>
                    <p className="text-xs mt-0.5 text-[var(--text-secondary)]">This action cannot be undone. All selected records will be permanently removed.</p>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-color)] bg-[var(--sidebar-hover)]">
                <button type="button" className="px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--sidebar-active)] rounded-lg transition-colors" onClick={() => setShowBulkConfirm(false)}>
                  Cancel
                </button>
                <button type="button" className="px-4 py-2 text-xs font-semibold text-white rounded-xl transition-colors bg-[var(--danger)] hover:opacity-90" onClick={handleBulkDelete}>
                  Delete {selectedIds.size} {selectedIds.size === 1 ? 'record' : 'records'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {aiTimeError && (
        <div className="mb-2 px-1 flex items-start justify-between gap-2 text-[12px] text-[var(--error)]">
          <span>{aiTimeError}</span>
          <button type="button" className="shrink-0 underline underline-offset-2 hover:opacity-80" onClick={() => setAiTimeError(null)}>
            Close
          </button>
        </div>
      )}

      <table className="project-task w-full">
        <thead className="project-task-thead sticky top-0 z-10">
          <tr>
            <th
              className="bg-[var(--card-bg-solid)] px-2 py-2 text-center text-xs font-semibold text-[var(--text-secondary)] w-8 border-b border-r border-[var(--border-color)] sticky left-0 z-[30]"
              style={{ minWidth: checkboxW, width: checkboxW }}
            >
              <input
                type="checkbox"
                className="rounded"
                checked={allSelected}
                ref={(el) => { if (el) el.indeterminate = someSelected; }}
                onChange={toggleSelectAll}
              />
            </th>
            {visibleCols.map((col) => {
              const isFrozenTitle = col.key === 'title';
              return (
                <ResizableHeader
                  key={col.key}
                  column={col}
                  onResize={handleResize}
                  stickyLeft={isFrozenTitle ? frozenLeftForTitle : undefined}
                  onContextMenu={(e) => handleColContextMenu(e, col)}
                  isDragTarget={dragOverColKey === col.key && dragColKey !== col.key}
                  isDragSource={dragColKey === col.key}
                  onDragStart={(e) => handleColDragStart(e, col.key)}
                  onDragOver={(e) => handleColDragOver(e, col.key)}
                  onDrop={(e) => handleColDrop(e, col.key)}
                  onDragEnd={handleColDragEnd}
                  isEditingName={editingColName?.key === col.key}
                  editingNameValue={editingColName?.key === col.key ? editingColName.label : ''}
                  onEditingNameChange={(val) => setEditingColName(prev => prev ? { ...prev, label: val } : null)}
                  onCommitRename={commitColRename}
                  onCancelRename={() => setEditingColName(null)}
                  onDoubleClick={() => {
                    if (col.key !== 'task_number') {
                      setEditingColName({ key: col.key, label: col.label });
                    }
                  }}
                  sortDir={sort?.field === col.key ? sort.direction : null}
                  onSort={onSortChange && col.key !== 'task_number' ? () => {
                    if (sort?.field === col.key) {
                      if (sort.direction === 'asc') onSortChange({ field: col.key, direction: 'desc' });
                      else onSortChange(null);
                    } else {
                      onSortChange({ field: col.key, direction: 'asc' });
                    }
                  } : undefined}
                  headerExtra={
                    col.key === 'time_to_do' && workspaceId ? (
                      <button
                        type="button"
                        className="shrink-0 px-1 py-0.5 rounded text-[9px] font-bold leading-none bg-[var(--primary)] text-white hover:opacity-90 disabled:opacity-40"
                        disabled={aiTimeLoading}
                        title="AI suggests time to do, start/end time, deadline, reminders. If tasks are selected → only those tasks; otherwise all non-Completed tasks in the table (same project when grouped)."
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          void handleAiSuggestTime();
                        }}
                      >
                        {aiTimeLoading ? '…' : 'AI'}
                      </button>
                    ) : undefined
                  }
                />
              );
            })}
            <th
              className="bg-[var(--card-bg-solid)] border-b border-[var(--border-color)] px-1 py-1.5 text-center align-middle"
              style={{ width: 80, minWidth: 80 }}
            >
              <button
                ref={addColBtnRef}
                type="button"
                onClick={() => { setShowAddColMenu(!showAddColMenu); setAddColStep('type'); }}
                className="mx-auto w-8 h-8 flex items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:text-[var(--primary)] hover:bg-[var(--primary-light)] transition-colors"
                title="Add column"
                aria-label="Add column"
              >
                <Plus size={15} strokeWidth={2} aria-hidden />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {displayTasks.flatMap((task) => {
            const isDropTarget = dragOverRowId === task.id && dragRowId !== null && dragRowId !== task.id;
            const rowElem = (
              <tr
                key={task.id}
                className={`task-row group ${focusTaskId === task.id ? 'task-row-highlight' : ''}${dragRowId === task.id ? ' opacity-40' : ''}`}
                data-task-id={task.id}
                draggable
                onDragStart={(e) => {
                  const grip = (e.target as HTMLElement).closest('[data-drag-handle]');
                  if (!grip || isDraggingCol.current) { e.preventDefault(); return; }
                  setDragRowId(task.id);
                  const ghost = document.createElement('div');
                  ghost.style.cssText = 'position:fixed;top:-9999px;width:1px;height:1px;';
                  document.body.appendChild(ghost);
                  e.dataTransfer.setDragImage(ghost, 0, 0);
                  setTimeout(() => document.body.removeChild(ghost), 0);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!dragRowId || isDraggingCol.current) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setDropAboveRow(e.clientY < rect.top + rect.height / 2);
                  setDragOverRowId(task.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!dragRowId || isDraggingCol.current || dragRowId === task.id) {
                    setDragRowId(null); setDragOverRowId(null); return;
                  }
                  const flatIds = displayTasks.map((t) => t.id);
                  const newIds = flatIds.filter((id) => id !== dragRowId);
                  const insertAt = newIds.indexOf(task.id);
                  newIds.splice(dropAboveRow ? insertAt : insertAt + 1, 0, dragRowId);
                  if (newIds.join() !== flatIds.join()) {
                    onReorderTasks?.(newIds);
                  }
                  setDragRowId(null); setDragOverRowId(null);
                }}
                onDragEnd={() => { setDragRowId(null); setDragOverRowId(null); }}
                onPointerDown={() => {
                  lastRowPointerRef.current = task.id;
                }}
              >
                <td
                  className={`text-center ${rowPadding} border-b border-r border-[var(--border-color)] sticky left-0 z-[5] ${selectedIds.has(task.id) ? 'bg-[var(--sidebar-active)]' : 'bg-[var(--card-bg-solid)] group-hover:bg-[var(--row-hover)]'}`}
                  style={{ minWidth: checkboxW, width: checkboxW }}
                >
                  <input
                    type="checkbox"
                    className="rounded"
                    checked={selectedIds.has(task.id)}
                    onChange={() => toggleSelect(task.id)}
                  />
                </td>
                {visibleCols.map((col) => {
                  const isFrozenTitle = col.key === 'title';
                  return (
                    <td
                      key={col.key}
                      className={`${rowPadding} border-b border-r border-[var(--border-color)] ${bodyAlignClass(col.key)} ${isFrozenTitle ? 'bg-[var(--card-bg-solid)] sticky z-[5] group-hover:bg-[var(--row-hover)]' : ''}`.trim()}
                      style={{
                        width: col.width,
                        maxWidth: col.width,
                        ...(isFrozenTitle ? { left: frozenLeftForTitle, minWidth: col.width } : {}),
                      }}
                    >
                      {renderCell(task, col)}
                    </td>
                  );
                })}
                <td
                  className={`${rowPadding} border-b border-[var(--border-color)] text-center align-middle`}
                  style={{ width: 80, minWidth: 80 }}
                >
                  <div className="flex items-center justify-center gap-0.5">
                    <button
                      type="button"
                      data-drag-handle
                      className="cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 text-[var(--text-tertiary)] hover:text-[var(--primary)] w-7 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--primary-light)] transition-opacity"
                      aria-label="Drag to reorder"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <GripVertical size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={`opacity-0 group-hover:opacity-100 text-[var(--text-tertiary)] hover:text-[var(--primary)] w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--primary-light)] transition-opacity`}
                      onClick={() => onAddRecordBelow?.(task.id)}
                      title="Add task below"
                      aria-label="Add task below"
                    >
                      <Plus size={14} strokeWidth={2.5} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={`mx-auto ${selectedIds.has(task.id) ? 'opacity-100 text-[var(--danger)]' : 'opacity-0 group-hover:opacity-100 text-[var(--text-tertiary)]'} hover:text-[var(--danger)] w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-[var(--danger-light)] transition-opacity`}
                      onClick={() => handleSingleCheckedDelete(task.id)}
                      title="Delete task"
                      aria-label="Delete task"
                    >
                      <Trash2 size={14} strokeWidth={2} aria-hidden />
                    </button>
                  </div>
                </td>
              </tr>
            );
            if (!isDropTarget) return [rowElem];
            const indicator = (
              <tr key={`di-${task.id}`} className="pointer-events-none" aria-hidden>
                <td colSpan={visibleCols.length + 2} style={{ height: 2, padding: 0, background: 'var(--primary)', borderBottom: 'none', borderTop: 'none' }} />
              </tr>
            );
            return dropAboveRow ? [indicator, rowElem] : [rowElem, indicator];
          })}
          {tasks.length === 0 && (
            <tr>
              <td colSpan={visibleCols.length + 2} className="py-16">
                <div className="flex flex-col items-center justify-center gap-2.5" style={{ color: 'var(--text-tertiary)' }}>
                  <ClipboardList size={36} strokeWidth={1.2} style={{ opacity: 0.35 }} />
                  <p className="text-[14px] font-medium" style={{ color: 'var(--text-secondary)' }}>No tasks here yet</p>
                  <p className="text-[12px]">Click &quot;+ Add Record&quot; below to create your first task.</p>
                </div>
              </td>
            </tr>
          )}
          {onAddRecord && (
            <tr>
              <td
                colSpan={visibleCols.length + 2}
                className="border-b border-[var(--border-color)]"
              >
                <button
                  type="button"
                  onClick={onAddRecord}
                  className="flex items-center gap-1.5 w-full px-3 py-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--primary)] hover:bg-[var(--primary-light)] transition-colors text-left"
                >
                  <Plus size={14} className="opacity-70" />
                  + Add Record
                </button>
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <AggregationFooter tasks={displayTasks} visibleCols={visibleCols} checkboxW={checkboxW} />
        </tfoot>
      </table>

      <ContextMenu
        state={contextMenu}
        onClose={() => setContextMenu(null)}
        onCopy={() => {
          if (contextMenu) {
            navigator.clipboard.writeText(contextMenu.taskTitle);
          }
        }}
        onOpen={() => {
          if (contextMenu && onOpenDetail) {
            onOpenDetail(contextMenu.taskId);
          }
        }}
        onEdit={() => {
          if (contextMenu) {
            const titleCell = document.querySelector(
              `[data-task-id="${contextMenu.taskId}"] .editable-cell`
            ) as HTMLElement;
            if (titleCell) {
              titleCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            }
          }
        }}
        onDelete={() => {
          if (contextMenu) {
            onDeleteTask(contextMenu.taskId);
          }
        }}
        onAddSubtask={onAddSubtask ? () => {
          if (contextMenu) {
            onAddSubtask(contextMenu.taskId);
          }
        } : undefined}
      />

      {/* Column header context menu */}
      {colContextMenu && createPortal(
        <>
          <div className="fixed inset-0 z-[100]" onClick={() => setColContextMenu(null)} />
          <div
            className="fixed z-[101] rounded-xl shadow-xl border border-[var(--border-color)] py-1 min-w-[180px] context-menu-appear mav-soft-popover"
            style={{
              left: Math.min(colContextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 800) - 200),
              top: Math.min(colContextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 600) - 200),
            }}
          >
            <button
              className="w-full px-3 py-2 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center gap-2.5 text-[var(--text-primary)] transition-colors"
              onClick={() => {
                setEditingColName({ key: colContextMenu.colKey, label: colContextMenu.colLabel });
                setColContextMenu(null);
              }}
            >
              <Pencil size={13} /> Edit name
            </button>
            {colContextMenu.isCustom && (
              <button
                className="w-full px-3 py-2 text-xs text-left hover:bg-[var(--sidebar-hover)] flex items-center gap-2.5 text-[var(--text-primary)] transition-colors"
                onClick={() => {
                  const col = columns.find((c) => c.key === colContextMenu.colKey);
                  setEditingColType({ key: colContextMenu.colKey, currentType: col?.dataType ?? 'text' });
                  setColContextMenu(null);
                }}
              >
                <List size={13} /> Edit type
              </button>
            )}
            {colContextMenu.canDelete && (
              <>
                <div className="h-px bg-[var(--border-color)] my-1" />
                <button
                  className="w-full px-3 py-2 text-xs text-left hover:bg-[var(--danger-light)] flex items-center gap-2.5 text-[var(--danger)] transition-colors"
                  onClick={() => deleteColumn(colContextMenu.colKey)}
                >
                  <Trash2 size={13} /> Delete column
                </button>
              </>
            )}
          </div>
        </>,
        document.body
      )}


      {/* Edit column type modal */}
      {editingColType && createPortal(
        <>
          <div className="fixed inset-0 z-[200] mav-soft-overlay" onClick={() => setEditingColType(null)} />
          <div className="fixed left-1/2 top-1/2 z-[201] w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-2xl shadow-2xl border border-[var(--border-color)] overflow-hidden glass-surface-strong modal-dialog-animate">
            <div className="px-4 py-3 border-b border-[var(--border-color)]">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Change column type</h3>
            </div>
            <div className="p-2">
              {([
                { type: 'task' as ColumnDataType, icon: <FileText size={14} className="text-[var(--primary)]" />, label: 'Task' },
                { type: 'text' as ColumnDataType, icon: <Type size={14} className="text-[var(--text-tertiary)]" />, label: 'Text' },
                { type: 'number' as ColumnDataType, icon: <Hash size={14} className="text-cyan-500" />, label: 'Number' },
                { type: 'currency' as ColumnDataType, icon: <span className="text-[14px] font-bold text-emerald-600 leading-none">₫</span>, label: 'Currency' },
                { type: 'checkbox' as ColumnDataType, icon: <CheckSquare size={14} className="text-teal-500" />, label: 'Checkbox' },
                { type: 'url' as ColumnDataType, icon: <Link size={14} className="text-sky-500" />, label: 'URL' },
                { type: 'email' as ColumnDataType, icon: <span className="text-[13px] font-bold text-blue-500 leading-none">@</span>, label: 'Email' },
                { type: 'phone' as ColumnDataType, icon: <span className="text-[13px] font-bold text-green-600 leading-none">#</span>, label: 'Phone' },
                { type: 'date' as ColumnDataType, icon: <Calendar size={14} className="text-[var(--green)]" />, label: 'Date' },
                { type: 'time' as ColumnDataType, icon: <Timer size={14} className="text-indigo-500" />, label: 'Time' },
                { type: 'time_estimate' as ColumnDataType, icon: <Clock size={14} className="text-[var(--orange)]" />, label: 'Time Estimate' },
                { type: 'dropdown' as ColumnDataType, icon: <List size={14} className="text-[var(--purple)]" />, label: 'Dropdown List' },
                { type: 'multi_select' as ColumnDataType, icon: <List size={14} className="text-pink-500" />, label: 'Multi-Select' },
                { type: 'rating' as ColumnDataType, icon: <Star size={14} fill="currentColor" strokeWidth={0} className="text-amber-400" />, label: 'Rating' },
                { type: 'progress' as ColumnDataType, icon: <span className="text-[11px] font-bold text-blue-500 leading-none">%</span>, label: 'Progress' },
                { type: 'color_label' as ColumnDataType, icon: <span className="w-3 h-3 rounded-sm bg-purple-500 inline-block" />, label: 'Color Label' },
              ]).map((t) => (
                <button
                  key={t.type}
                  type="button"
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-left rounded-lg transition-colors ${editingColType.currentType === t.type ? 'bg-[var(--sidebar-active)] text-[var(--primary)]' : 'hover:bg-[var(--sidebar-hover)] text-[var(--text-primary)]'}`}
                  onClick={() => commitColTypeChange(t.type)}
                >
                  <div className="w-7 h-7 rounded-lg bg-[var(--sidebar-bg)] flex items-center justify-center shrink-0">{t.icon}</div>
                  <span className="text-xs font-medium">{t.label}</span>
                  {editingColType.currentType === t.type && <span className="ml-auto text-[var(--primary)] text-[10px] font-semibold">Current</span>}
                </button>
              ))}
            </div>
          </div>
        </>,
        document.body
      )}

      {showAddColMenu && createPortal(
        <>
          <div className="fixed inset-0 z-[100]" onClick={resetAddCol} />
          <div
            className="fixed z-[101] w-[260px] rounded-2xl shadow-xl border border-[var(--border-color)] overflow-hidden mav-soft-popover"
            style={{
              top: (addColBtnRef.current?.getBoundingClientRect().bottom ?? 0) + 4,
              left: Math.min(
                (addColBtnRef.current?.getBoundingClientRect().left ?? 0),
                window.innerWidth - 272
              ),
            }}
          >
            {addColStep === 'type' && (
              <div className="p-2 flex flex-col">
                <div className="px-2 py-1.5 text-[10px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wide">
                  Column type
                </div>
                <div className="space-y-0.5 max-h-[300px] overflow-y-auto pr-1">
                  {([
                    { type: 'task' as ColumnDataType, icon: <FileText size={14} className="text-blue-500" />, label: 'Task', desc: 'Linked task reference' },
                    { type: 'text' as ColumnDataType, icon: <Type size={14} className="text-gray-500" />, label: 'Text', desc: 'Free text field' },
                    { type: 'number' as ColumnDataType, icon: <Hash size={14} className="text-cyan-500" />, label: 'Number', desc: 'Integer or decimal value' },
                    { type: 'currency' as ColumnDataType, icon: <span className="text-[14px] font-bold text-emerald-600 leading-none">₫</span>, label: 'Currency', desc: 'VND / USD with formatting' },
                    { type: 'checkbox' as ColumnDataType, icon: <CheckSquare size={14} className="text-teal-500" />, label: 'Checkbox', desc: 'Yes / No toggle' },
                    { type: 'url' as ColumnDataType, icon: <Link size={14} className="text-sky-500" />, label: 'URL', desc: 'Clickable link' },
                    { type: 'email' as ColumnDataType, icon: <span className="text-[13px] font-bold text-blue-500 leading-none">@</span>, label: 'Email', desc: 'Email address (mailto link)' },
                    { type: 'phone' as ColumnDataType, icon: <span className="text-[13px] font-bold text-green-600 leading-none">#</span>, label: 'Phone', desc: 'Phone number (tel link)' },
                    { type: 'date' as ColumnDataType, icon: <Calendar size={14} className="text-green-500" />, label: 'Date', desc: 'Date picker' },
                    { type: 'time' as ColumnDataType, icon: <Timer size={14} className="text-indigo-500" />, label: 'Time', desc: 'HH:mm clock time' },
                    { type: 'time_estimate' as ColumnDataType, icon: <Clock size={14} className="text-orange-500" />, label: 'Time Estimate', desc: 'Hours / Days picker' },
                    { type: 'dropdown' as ColumnDataType, icon: <List size={14} className="text-purple-500" />, label: 'Dropdown List', desc: 'Custom options with colors' },
                    { type: 'multi_select' as ColumnDataType, icon: <List size={14} className="text-pink-500" />, label: 'Multi-Select', desc: 'Multiple tags at once' },
                    { type: 'rating' as ColumnDataType, icon: <Star size={14} fill="currentColor" strokeWidth={0} className="text-amber-400" />, label: 'Rating', desc: 'Star rating (1–5)' },
                    { type: 'progress' as ColumnDataType, icon: <span className="text-[11px] font-bold text-blue-500 leading-none">%</span>, label: 'Progress', desc: '0–100% progress bar' },
                    { type: 'color_label' as ColumnDataType, icon: <span className="w-3 h-3 rounded-sm bg-purple-500 inline-block" />, label: 'Color Label', desc: 'Color swatch picker' },
                  ]).map((t) => (
                    <button
                      key={t.type}
                      type="button"
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
                      onClick={() => { setAddColType(t.type); setAddColStep(t.type === 'dropdown' || t.type === 'multi_select' ? 'dropdown-setup' : 'name'); }}
                    >
                      <div className="w-7 h-7 rounded-lg bg-[var(--sidebar-bg)] flex items-center justify-center shrink-0">
                        {t.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--text-primary)]">{t.label}</div>
                        <div className="text-[10px] text-[var(--text-tertiary)]">{t.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {addColStep === 'name' && (
              <div className="p-3 space-y-2">
                <div className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wide">Column name</div>
                <input
                  type="text"
                  value={addColLabel}
                  onChange={(e) => setAddColLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitAddCol(); if (e.key === 'Escape') resetAddCol(); }}
                  placeholder="Enter column name..."
                  className="text-xs w-full border border-[var(--border-color)] bg-[var(--sidebar-bg)] text-[var(--text-primary)] rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[var(--primary-light)] focus:border-transparent"
                  autoFocus
                />
                <div className="flex items-center gap-2">
                  <button type="button" className="text-xs px-3 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors" onClick={() => setAddColStep('type')}>Back</button>
                  <button type="button" disabled={!addColLabel.trim()} className="flex-1 text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40 font-medium transition-colors" onClick={commitAddCol}>
                    Add column
                  </button>
                </div>
              </div>
            )}

            {addColStep === 'dropdown-setup' && (
              <div className="p-3 space-y-2">
                <div className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wide">Column name</div>
                <input
                  type="text"
                  value={addColLabel}
                  onChange={(e) => setAddColLabel(e.target.value)}
                  placeholder="Enter column name..."
                  className="text-xs w-full border border-[var(--border-color)] bg-[var(--sidebar-bg)] text-[var(--text-primary)] rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[var(--primary-light)] focus:border-transparent"
                  autoFocus
                />
                <div className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wide pt-1">
                  {addColType === 'multi_select' ? 'Tags / Options' : 'Options'}
                </div>
                <div className="space-y-1 max-h-[120px] overflow-y-auto">
                  {dropdownItems.map((item, i) => (
                    <div key={i} className="flex items-center gap-1.5 px-1">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                      <span className="text-xs flex-1 truncate text-[var(--text-secondary)]">{item.label}</span>
                      <button type="button" className="text-[var(--text-tertiary)] hover:text-red-500 p-0.5" onClick={() => setDropdownItems(dropdownItems.filter((_, j) => j !== i))}>
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-0.5 flex-wrap items-center">
                  {DROPDOWN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`w-5 h-5 rounded-full border-2 transition-transform ${newDropdownColor === c ? 'border-[var(--text-primary)] scale-110' : 'border-transparent hover:scale-105'}`}
                      style={{ backgroundColor: c }}
                      onClick={() => setNewDropdownColor(c)}
                    />
                  ))}
                  <input
                    type="color"
                    value={newDropdownColor}
                    onChange={(e) => setNewDropdownColor(e.target.value)}
                    className="w-5 h-5 rounded-full cursor-pointer border border-[var(--border-color)] p-0"
                    title="Custom color"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newDropdownLabel}
                    onChange={(e) => setNewDropdownLabel(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') addDropdownItem(); }}
                    placeholder="Option label"
                    className="text-xs flex-1 border border-[var(--border-color)] bg-[var(--sidebar-bg)] text-[var(--text-primary)] rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                  <button type="button" disabled={!newDropdownLabel.trim()} className="text-xs px-2.5 py-1.5 bg-[var(--sidebar-bg)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--sidebar-hover)] disabled:opacity-40 font-medium" onClick={addDropdownItem}>
                    <Plus size={12} />
                  </button>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button type="button" className="text-xs px-3 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors" onClick={() => setAddColStep('type')}>Back</button>
                  <button
                    type="button"
                    disabled={!addColLabel.trim() || dropdownItems.length === 0}
                    className="flex-1 text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40 font-medium transition-colors"
                    onClick={commitAddCol}
                  >
                    Add column
                  </button>
                </div>
              </div>
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
