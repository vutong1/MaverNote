'use client';

import { useState, useRef, useEffect, useCallback, useMemo, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Plus, ExternalLink, Trash2, Edit2, Copy, Pencil, CalendarClock, Calendar } from 'lucide-react';
import TaskDetailModal from '@/components/TaskDetailModal';
import ConfirmModal from '@/components/ConfirmModal';

import { Task } from '@/types';

const _KV_API = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';
async function kvFetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${_KV_API}${path}`, { headers: { 'Content-Type': 'application/json' }, credentials: 'include', ...opts });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

function kanbanLocalKey(userId?: string) {
  return userId ? `${userId}:mavernote_kanban_columns` : 'mavernote_kanban_columns';
}

interface KanbanViewProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  onAddTask?: (task: Partial<Task>) => void;
  onDeleteTask?: (id: string) => void;
  onAddSubtask?: (parentTaskId: string) => void;
  onReorderTasks?: (orderedIds: string[]) => void;
  workspaceId?: string;
  /** Scope localStorage fallback per user (shared devices) */
  userId?: string;
}

interface Column {
  key: string;
  label: string;
  dotColor: string;
}

const DEFAULT_COLUMNS: Column[] = [
  { key: 'Todo', label: 'Todo', dotColor: '#8e8e93' },
  { key: 'In process', label: 'In Process', dotColor: '#ff9500' },
  { key: 'Stalled', label: 'Stalled', dotColor: '#af52de' },
  { key: 'Completed', label: 'Completed', dotColor: '#34c759' },
];

const _MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function _startOfDay(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function _parseDMY(s: string): Date | null {
  if (!s) return null;
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10));
  return isNaN(d.getTime()) ? null : d;
}
function prettyDateDMY(s: string | null | undefined): string {
  if (!s) return '';
  const raw = String(s).trim();
  const [datePart, timePart] = raw.split(' ');
  const d = _parseDMY(datePart || '');
  if (!d) return raw;
  const today = _startOfDay(new Date());
  const diff = Math.round((_startOfDay(d).getTime() - today.getTime()) / 86400000);
  let label: string;
  if (diff === 0) label = 'Today';
  else if (diff === 1) label = 'Tomorrow';
  else if (diff === -1) label = 'Yesterday';
  else {
    const sameYear = d.getFullYear() === today.getFullYear();
    label = sameYear
      ? `${d.getDate()} ${_MONTHS_SHORT[d.getMonth()]}`
      : `${d.getDate()} ${_MONTHS_SHORT[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
  }
  return timePart ? `${label} · ${timePart}` : label;
}
function prettyRangeDMY(start: string, end: string): string {
  const s = prettyDateDMY(start);
  const e = prettyDateDMY(end);
  if (s && e) return `${s} – ${e}`;
  return s || e || '';
}
function isOverdueDMY(s: string | null | undefined): boolean {
  if (!s) return false;
  const d = _parseDMY(String(s).trim().split(' ')[0] || '');
  if (!d) return false;
  return _startOfDay(d).getTime() < _startOfDay(new Date()).getTime();
}

const PRIORITY_STYLES: Record<string, { bg: string; text: string; border: string }> = {
  Important: { bg: 'rgba(255,59,48,0.08)', text: 'var(--danger)', border: 'rgba(255,59,48,0.15)' },
  Normal: { bg: 'rgba(52,199,89,0.08)', text: 'var(--success)', border: 'rgba(52,199,89,0.15)' },
  Low: { bg: 'rgba(142,142,147,0.08)', text: 'var(--text-secondary)', border: 'rgba(142,142,147,0.12)' },
};

// ─── Context Menu ────────────────────────────────────────────────────────────
function ContextMenu({ x, y, onCopy, onOpen, onAddSubtask, onDelete, onClose }: {
  x: number;
  y: number;
  onCopy: () => void;
  onOpen: () => void;
  onAddSubtask?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);

  const mx = Math.min(x, (typeof window !== 'undefined' ? window.innerWidth : 800) - 180);
  const my = Math.min(y, (typeof window !== 'undefined' ? window.innerHeight : 600) - 160);

  const items = [
    { label: 'Copy', icon: <Copy size={13} />, action: onCopy, cls: '' },
    { label: 'Open', icon: <ExternalLink size={13} />, action: onOpen, cls: '' },
    ...(onAddSubtask ? [{ label: 'Add Subtask', icon: <Plus size={13} />, action: onAddSubtask, cls: '' }] : []),
    ...(onDelete ? [{ label: 'Delete', icon: <Trash2 size={13} />, action: onDelete, cls: 'text-[var(--danger)] hover:!bg-[var(--danger-light)]' }] : []),
  ];

  return createPortal(
    <div
      ref={ref}
      className="fixed z-[200] rounded-xl border border-[var(--border-color)] shadow-2xl py-1 min-w-[170px] context-menu-appear mav-soft-popover"
      style={{ left: mx, top: my }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--text-primary)] transition-colors ${item.cls}`}
          onClick={() => { item.action(); onClose(); }}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>,
    document.body
  );
}

// ─── Inline Title ────────────────────────────────────────────────────────────
function InlineTitle({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) { setDraft(value); setTimeout(() => inputRef.current?.focus(), 0); }
  }, [editing, value]);

  const commit = useCallback(() => {
    setEditing(false);
    const t = draft.trim();
    if (t && t !== value) onSave(t); else setDraft(value);
  }, [draft, value, onSave]);

  if (editing) {
    return (
      <textarea
        ref={(el) => {
          if (el) {
            el.focus();
            el.style.height = '0';
            el.style.height = el.scrollHeight + 'px';
          }
        }}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          e.target.style.height = '0';
          e.target.style.height = e.target.scrollHeight + 'px';
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            commit();
          }
          if (e.key === 'Escape') {
            setEditing(false);
            setDraft(value);
          }
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className="w-full mb-2 text-[13px] font-semibold bg-[var(--background)] border border-[var(--primary)] rounded-lg px-2 py-1 outline-none ring-2 ring-[var(--primary)]/20 text-[var(--text-primary)] resize-none overflow-hidden"
        style={{ letterSpacing: '-0.01em', lineHeight: '1.4' }}
      />
    );
  }

  return (
    <div
      className="text-[13px] font-semibold mb-2.5 rounded px-0.5 -mx-0.5 cursor-text hover:bg-[var(--sidebar-hover)] transition-colors break-words"
      style={{ 
        color: 'var(--text-primary)', 
        letterSpacing: '-0.01em',
        wordBreak: 'break-word',
        overflowWrap: 'anywhere'
      }}
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
      onPointerDown={(e) => e.stopPropagation()}
      title="Click to rename"
    >
      {value || <span style={{ color: 'var(--text-tertiary)', fontStyle: 'italic' }}>Untitled</span>}
    </div>
  );
}

// ─── KanbanCard ──────────────────────────────────────────────────────────────
function KanbanCard({
  task,
  isDragging,
  isOver,
  onDragStart,
  onDragEnd,
  onDragEnter,
  onContextMenu,
  onUpdateTask,
  onOpenDetail,
}: {
  task: Task;
  isDragging: boolean;
  isOver: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragEnter: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  onOpenDetail: () => void;
}) {
  const pStyle = PRIORITY_STYLES[task.priority] || PRIORITY_STYLES.Normal;

  const startDt = task.start_datetime || [task.start_date, task.start_time].filter(Boolean).join(' ');
  const endDt = task.end_datetime || [task.end_date, task.end_time].filter(Boolean).join(' ');
  const timeInfo = prettyRangeDMY(startDt, endDt);
  const rawDeadline = task.estimate_deadline || task.end_date || '';
  const deadline = prettyDateDMY(rawDeadline);
  const deadlineOverdue = isOverdueDMY(rawDeadline);

  return (
    <div
      draggable
      onDragStart={(e) => {
        const ghost = document.createElement('div');
        ghost.style.cssText = 'position:fixed;top:-9999px;width:1px;height:1px;';
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 0, 0);
        setTimeout(() => document.body.removeChild(ghost), 0);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onDragEnter={(e) => { e.preventDefault(); onDragEnter(); }}
      onDragOver={(e) => e.preventDefault()}
      onContextMenu={onContextMenu}
      className={`group relative rounded-xl p-3.5 transition-all select-none
        ${isDragging
          ? 'opacity-40 scale-[0.97] shadow-none cursor-grabbing'
          : 'shadow-sm hover:shadow-md cursor-grab active:cursor-grabbing'}
        ${isOver && !isDragging ? 'ring-2 ring-[var(--primary)] ring-offset-1' : ''}
      `}
      style={{
        background: 'var(--card-bg-solid)',
        border: '1px solid var(--border-color)',
        transform: isDragging ? 'rotate(1.5deg) scale(0.97)' : undefined,
      }}
    >
      <InlineTitle value={task.title} onSave={(v) => onUpdateTask(task.id, { title: v })} />

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] px-2 py-[3px] rounded-md font-medium" style={{ background: pStyle.bg, color: pStyle.text, border: `1px solid ${pStyle.border}` }}>
          {task.priority}
        </span>
        {task.work_for && (
          <span className="text-[10px] px-2 py-[3px] rounded-md font-medium" style={{ background: 'var(--primary-light)', color: 'var(--primary)', border: '1px solid rgba(0,122,255,0.15)' }}>
            {task.work_for}
          </span>
        )}
        <button
          type="button"
          className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity text-[var(--text-tertiary)] hover:text-[var(--primary)] p-0.5 hover:bg-[var(--primary-light)] rounded-md"
          title="Open details"
          onClick={(e) => { e.stopPropagation(); onOpenDetail(); }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <ExternalLink size={11} strokeWidth={2} />
        </button>
      </div>

      {timeInfo && (
        <div className="flex items-center gap-1 mt-2.5 text-[10px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
          <CalendarClock size={10} className="shrink-0" aria-hidden />
          <span className="truncate">{timeInfo}</span>
        </div>
      )}
      {deadline && (
        <div className={`flex items-center gap-1 mt-1 text-[10px] tabular-nums ${deadlineOverdue ? 'text-red-500 font-medium' : ''}`} style={deadlineOverdue ? undefined : { color: 'var(--text-tertiary)' }}>
          <Calendar size={10} className="shrink-0" aria-hidden />
          <span className="truncate">Deadline: {deadline}</span>
        </div>
      )}
    </div>
  );
}

// ─── KanbanView ───────────────────────────────────────────────────────────────
export default function KanbanView({ tasks, onUpdateTask, onAddTask, onDeleteTask, onAddSubtask, onReorderTasks, workspaceId, userId }: KanbanViewProps) {
  const [columns, setColumns] = useState<Column[]>(DEFAULT_COLUMNS);
  const loadedRef = useRef(false);

  const [dragging, setDragging] = useState<{ taskId: string; fromCol: string } | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [overCard, setOverCard] = useState<string | null>(null);
  // null = append to end of column; a task id = insert before that task
  const [dropBeforeCard, setDropBeforeCard] = useState<string | null | undefined>(undefined);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; taskId: string } | null>(null);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [deleteColConfirmKey, setDeleteColConfirmKey] = useState<string | null>(null);

  // Pre-compute flat task list per column (depth-first tree walk) for use in reorder
  const colTasksMap = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const col of columns) {
      const raw = tasks.filter((t) => t.status === col.key);
      const idSet = new Set(raw.map((t) => t.id));
      const cMap = new Map<string, Task[]>();
      const topLevel: Task[] = [];
      for (const t of raw) {
        if (t.parent_task_id && idSet.has(t.parent_task_id)) {
          const sib = cMap.get(t.parent_task_id) || [];
          sib.push(t);
          cMap.set(t.parent_task_id, sib);
        } else {
          topLevel.push(t);
        }
      }
      const flat: Task[] = [];
      const walk = (list: Task[]) => { for (const t of list) { flat.push(t); const kids = cMap.get(t.id); if (kids) walk(kids); } };
      walk(topLevel);
      map.set(col.key, flat);
    }
    return map;
  }, [tasks, columns]);

  // Load kanban columns from DB (workspace-scoped) on mount
  useEffect(() => {
    loadedRef.current = false;
    const lsKey = kanbanLocalKey(userId);
    if (!workspaceId) {
      const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
      if (saved) { try { setColumns(JSON.parse(saved)); } catch {} }
      loadedRef.current = true;
      return;
    }
    kvFetch<{ value: Column[] | null }>(`/workspaces/${workspaceId}/settings/kanban_columns`)
      .then(r => { if (r.value && Array.isArray(r.value)) setColumns(r.value); })
      .catch(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
        if (saved) { try { setColumns(JSON.parse(saved)); } catch {} }
      })
      .finally(() => { loadedRef.current = true; });
  }, [workspaceId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist kanban columns to DB whenever they change (debounced, skip initial load)
  useEffect(() => {
    if (!loadedRef.current) return;
    const lsKey = kanbanLocalKey(userId);
    if (!workspaceId) {
      if (typeof window !== 'undefined') localStorage.setItem(lsKey, JSON.stringify(columns));
      return;
    }
    const timer = setTimeout(() => {
      kvFetch(`/workspaces/${workspaceId}/settings/kanban_columns`, { method: 'PUT', body: JSON.stringify({ value: columns }) })
        .catch(() => { if (typeof window !== 'undefined') localStorage.setItem(lsKey, JSON.stringify(columns)); });
    }, 800);
    return () => clearTimeout(timer);
  }, [columns, workspaceId, userId]);

  const handleDragStart = useCallback((taskId: string, fromCol: string) => {
    setDragging({ taskId, fromCol });
    setOverCol(fromCol);
  }, []);

  const handleDragEnd = useCallback(() => {
    if (dragging && overCol) {
      if (overCol !== dragging.fromCol) {
        // Cross-column: change status
        onUpdateTask(dragging.taskId, { status: overCol as Task['status'] });
      } else if (dropBeforeCard !== undefined && overCard !== null) {
        // Same-column: reorder
        const colFlat = colTasksMap.get(overCol) || [];
        const flatIds = colFlat.map((t) => t.id);
        const newIds = flatIds.filter((id) => id !== dragging.taskId);
        if (dropBeforeCard === null) {
          newIds.push(dragging.taskId);
        } else {
          const ins = newIds.indexOf(dropBeforeCard);
          newIds.splice(ins >= 0 ? ins : newIds.length, 0, dragging.taskId);
        }
        if (newIds.join() !== flatIds.join()) {
          onReorderTasks?.(newIds);
        }
      }
    }
    setDragging(null);
    setOverCol(null);
    setOverCard(null);
    setDropBeforeCard(undefined);
  }, [dragging, overCol, overCard, dropBeforeCard, colTasksMap, onUpdateTask, onReorderTasks]);

  const handleAddColumn = () => {
    const key = `Custom-${Date.now()}`;
    setColumns([...columns, { key, label: 'New Column', dotColor: '#8e8e93' }]);
  };

  const handleDeleteColumn = (key: string) => {
    setDeleteColConfirmKey(key);
  };

  const handleDeleteColumnConfirmed = () => {
    if (deleteColConfirmKey) setColumns(columns.filter(c => c.key !== deleteColConfirmKey));
    setDeleteColConfirmKey(null);
  };

  const handleRenameColumn = (key: string, label: string) => {
    setColumns(columns.map(c => c.key === key ? { ...c, label } : c));
    setEditingColId(null);
  };

  const detailTask = detailTaskId ? tasks.find((t) => t.id === detailTaskId) ?? null : null;

  return (
    <>
      <div className="flex-1 overflow-auto p-3 sm:p-5 pb-28">
        <div className="flex gap-3 sm:gap-4 min-h-full items-start overflow-x-auto pb-4">
          {columns.map((col) => {
            // Use pre-computed flat task list from useMemo (depth-first tree walk)
            const colFlat = colTasksMap.get(col.key) || [];
            // We still need colCMap for tree-guide rendering
            const colTasksRaw = tasks.filter((t) => t.status === col.key);
            const colIdSet = new Set(colTasksRaw.map(t => t.id));
            const colCMap = new Map<string, Task[]>();
            for (const t of colTasksRaw) {
              if (t.parent_task_id && colIdSet.has(t.parent_task_id)) {
                const siblings = colCMap.get(t.parent_task_id) || [];
                siblings.push(t);
                colCMap.set(t.parent_task_id, siblings);
              }
            }
            const colTasks: (Task & { _depth: number; _isLast: boolean })[] = [];
            const walkCol = (list: Task[], depth: number) => {
              for (let i = 0; i < list.length; i++) {
                (list[i] as any)._depth = depth;
                (list[i] as any)._isLast = i === list.length - 1;
                colTasks.push(list[i] as any);
                const kids = colCMap.get(list[i].id);
                if (kids) walkCol(kids, depth + 1);
              }
            };
            const colTopLevelForRender: Task[] = [];
            for (const t of colTasksRaw) {
              if (!t.parent_task_id || !colIdSet.has(t.parent_task_id)) colTopLevelForRender.push(t);
            }
            walkCol(colTopLevelForRender, 0);
            const flatIds = colFlat.map(t => t.id);
            const isActiveDropTarget = dragging && overCol === col.key;
            const isEditing = editingColId === col.key;

            return (
              <div
                key={col.key}
                className="flex-1 min-w-[280px] max-w-[320px] flex flex-col"
                onDragOver={(e) => { e.preventDefault(); setOverCol(col.key); }}
                onDragEnter={(e) => { e.preventDefault(); setOverCol(col.key); }}
                onDrop={(e) => { e.preventDefault(); handleDragEnd(); }}
              >
                {/* Column Header */}
                <div className="group/header flex items-center gap-2.5 px-3 py-2.5 rounded-xl mb-2.5 bg-[var(--sidebar-hover)]">
                  <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: col.dotColor }} />
                  
                  {isEditing ? (
                    <input
                      autoFocus
                      defaultValue={col.label}
                      onBlur={(e) => handleRenameColumn(col.key, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameColumn(col.key, (e.target as HTMLInputElement).value);
                        if (e.key === 'Escape') setEditingColId(null);
                      }}
                      className="text-[13px] font-semibold bg-transparent border-b border-[var(--primary)] outline-none w-full"
                    />
                  ) : (
                    <span 
                      className="text-[13px] font-semibold cursor-text truncate mr-auto" 
                      style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}
                      onDoubleClick={() => setEditingColId(col.key)}
                    >
                      {col.label}
                    </span>
                  )}

                  <span className="text-[11px] px-2 py-0.5 rounded-full font-medium" style={{ color: 'var(--text-tertiary)', background: 'var(--card-bg)' }}>
                    {colTasks.length}
                  </span>

                  <div className="flex items-center gap-0.5 opacity-0 group-hover/header:opacity-100 transition-opacity">
                    <button
                      type="button"
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:text-[var(--danger)] hover:bg-red-500/10"
                      title="Delete Column"
                      onClick={() => handleDeleteColumn(col.key)}
                    >
                      <Trash2 size={12} />
                    </button>
                    <button
                      type="button"
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:text-[var(--primary)] hover:bg-[var(--primary-light)]"
                      title={`Add to ${col.label}`}
                      onClick={() => onAddTask?.({ status: col.key as Task['status'], title: '' })}
                    >
                      <Plus size={14} strokeWidth={2.5} />
                    </button>
                  </div>
                </div>

                {/* Drop zone */}
                <div
                  className={`flex-1 flex flex-col gap-2.5 rounded-xl p-1.5 min-h-[150px] transition-all ${isActiveDropTarget ? 'ring-2 ring-offset-1 bg-[var(--sidebar-hover)]' : ''}`}
                  style={{ ringColor: col.dotColor } as React.CSSProperties}
                >
                  {colTasks.length === 0 && !isActiveDropTarget && (
                    <div
                      className="flex-1 text-center py-10 text-[12px] rounded-xl flex flex-col items-center justify-center"
                      style={{ color: 'var(--text-tertiary)', border: '2px dashed var(--border-color)', background: 'var(--sidebar-hover)' }}
                    >
                      <Plus size={20} className="mb-2 opacity-50" />
                      Drop tasks here
                    </div>
                  )}

                  {colTasks.map((task) => {
                    const depth = (task as any)._depth || 0;
                    const isLast = (task as any)._isLast;
                    const hasKids = colCMap.has(task.id);
                    const parentName = depth === 0 && task.parent_task_id && !colIdSet.has(task.parent_task_id)
                      ? tasks.find(t => t.id === task.parent_task_id)?.title
                      : null;
                    // Drop indicator: show a line BEFORE this card when it's the drop target
                    const showIndicatorBefore =
                      dragging && overCol === col.key &&
                      dragging.taskId !== task.id &&
                      dropBeforeCard === task.id;
                    return (
                      <Fragment key={task.id}>
                        {showIndicatorBefore && (
                          <div className="h-0.5 rounded-full mx-1 shrink-0" style={{ background: col.dotColor }} />
                        )}
                        <div
                          className="flex"
                          style={{ paddingLeft: depth * 20 }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (!dragging) return;
                            setOverCol(col.key);
                            setOverCard(task.id);
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            const isAbove = e.clientY < rect.top + rect.height / 2;
                            const idx = flatIds.indexOf(task.id);
                            setDropBeforeCard(isAbove ? task.id : (flatIds[idx + 1] ?? null));
                          }}
                        >
                          {depth > 0 && (
                            <div className="tree-guide">
                              {isLast ? (
                                <><div className="tree-elbow-top" /><div className="tree-elbow-bend" /></>
                              ) : (
                                <><div className="tree-tee-top" /><div className="tree-tee-bend" /><div className="tree-tee-bottom" /></>
                              )}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            {parentName && (
                              <div className="text-[10px] text-[var(--text-tertiary)] mb-0.5 truncate pl-1" title={parentName}>
                                ↳ {parentName}
                              </div>
                            )}
                            <KanbanCard
                              task={task}
                              isDragging={dragging?.taskId === task.id}
                              isOver={overCard === task.id && dragging?.taskId !== task.id}
                              onDragStart={() => handleDragStart(task.id, col.key)}
                              onDragEnd={handleDragEnd}
                              onDragEnter={() => setOverCard(task.id)}
                              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setContextMenu({ x: e.clientX, y: e.clientY, taskId: task.id }); }}
                              onUpdateTask={onUpdateTask}
                              onOpenDetail={() => setDetailTaskId(task.id)}
                            />
                          </div>
                        </div>
                      </Fragment>
                    );
                  })}

                  {/* Indicator at end of column when dropping after last card */}
                  {dragging && overCol === col.key && dropBeforeCard === null && colTasks.length > 0 && (
                    <div className="h-0.5 rounded-full mx-1 shrink-0" style={{ background: col.dotColor }} />
                  )}
                  
                  {isActiveDropTarget && colTasks.length === 0 && (
                    <div
                      className="h-16 rounded-xl border-2 border-dashed flex items-center justify-center text-[11px] font-medium transition-all"
                      style={{ borderColor: col.dotColor, color: col.dotColor, background: `color-mix(in srgb, ${col.dotColor} 6%, transparent)` }}
                    >
                      Drop to move here
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Add Column Button */}
          <button
            type="button"
            onClick={handleAddColumn}
            className="group flex flex-col items-center justify-center min-w-[280px] h-[150px] rounded-2xl border-2 border-dashed border-[var(--border-color)] hover:border-[var(--primary)] hover:bg-[var(--sidebar-hover)] transition-all bg-transparent shrink-0"
          >
            <div className="w-10 h-10 rounded-full flex items-center justify-center bg-[var(--sidebar-hover)] group-hover:bg-[var(--primary-light)] text-[var(--text-tertiary)] group-hover:text-[var(--primary)] transition-colors mb-3">
              <Plus size={20} strokeWidth={3} />
            </div>
            <span className="text-[13px] font-semibold text-[var(--text-tertiary)] group-hover:text-[var(--primary)]">Add column</span>
          </button>
        </div>
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onCopy={() => {
            const task = tasks.find((t) => t.id === contextMenu.taskId);
            if (task) navigator.clipboard.writeText(task.title);
          }}
          onOpen={() => setDetailTaskId(contextMenu.taskId)}
          onAddSubtask={onAddSubtask ? () => onAddSubtask(contextMenu.taskId) : undefined}
          onDelete={onDeleteTask ? () => onDeleteTask(contextMenu.taskId) : undefined}
          onClose={() => setContextMenu(null)}
        />
      )}

      {detailTask && (
        <TaskDetailModal
          task={detailTask}
          onClose={() => setDetailTaskId(null)}
          onUpdateTask={onUpdateTask}
        />
      )}

      <ConfirmModal
        open={!!deleteColConfirmKey}
        title="Delete column?"
        message="Tasks in this column will be hidden from view. You can restore them by recreating a column with the same name."
        confirmLabel="Delete"
        onConfirm={handleDeleteColumnConfirmed}
        onCancel={() => setDeleteColConfirmKey(null)}
      />
    </>
  );
}
