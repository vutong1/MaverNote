'use client';

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Copy, ExternalLink, Inbox, Plus, Target, Trash2 } from 'lucide-react';
import { Task } from '@/types';
import TaskDetailModal from '@/components/TaskDetailModal';

interface EisenhowerMatrixProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  onAddTask?: (task: Partial<Task>) => void;
  onDeleteTask?: (id: string) => void;
  onAddSubtask?: (parentTaskId: string) => void;
}

import { isTaskUrgent, isTaskImportant } from '@/lib/task-heuristics';

// ── Quadrant config ──────────────────────────────────────────────────────────
const QUADRANTS = [
  {
    id: 'do',
    label: 'Do First',
    subtitle: 'Quan trọng & Khẩn cấp',
    description: 'Làm ngay bây giờ',
    accent: '#ff3b30',
    bg: 'rgba(255,59,48,0.06)',
    border: 'rgba(255,59,48,0.18)',
    icon: <AlertTriangle size={16} strokeWidth={2.5} />,
    test: (t: Task) => isTaskImportant(t) && isTaskUrgent(t),
  },
  {
    id: 'schedule',
    label: 'Schedule',
    subtitle: 'Quan trọng & Không khẩn cấp',
    description: 'Lên kế hoạch thực hiện',
    accent: '#007aff',
    bg: 'rgba(0,122,255,0.06)',
    border: 'rgba(0,122,255,0.18)',
    icon: <Target size={16} strokeWidth={2.5} />,
    test: (t: Task) => isTaskImportant(t) && !isTaskUrgent(t),
  },
  {
    id: 'delegate',
    label: 'Delegate',
    subtitle: 'Không quan trọng & Khẩn cấp',
    description: 'Giao cho người khác',
    accent: '#ff9500',
    bg: 'rgba(255,149,0,0.06)',
    border: 'rgba(255,149,0,0.18)',
    icon: <Clock size={16} strokeWidth={2.5} />,
    test: (t: Task) => !isTaskImportant(t) && isTaskUrgent(t),
  },
  {
    id: 'eliminate',
    label: 'Eliminate',
    subtitle: 'Không quan trọng & Không khẩn cấp',
    description: 'Bỏ qua hoặc làm sau',
    accent: '#8e8e93',
    bg: 'rgba(142,142,147,0.06)',
    border: 'rgba(142,142,147,0.18)',
    icon: <Inbox size={16} strokeWidth={2.5} />,
    test: (t: Task) => !isTaskImportant(t) && !isTaskUrgent(t),
  },
];

// ── Context Menu ─────────────────────────────────────────────────────────────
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
  const mx = Math.min(x, (typeof window !== 'undefined' ? window.innerWidth : 800) - 200);
  const my = Math.min(y, (typeof window !== 'undefined' ? window.innerHeight : 600) - 160);

  const items = [
    { label: 'Copy', icon: <Copy size={13} />, action: onCopy, cls: '' },
    { label: 'Open', icon: <ExternalLink size={13} />, action: onOpen, cls: '' },
    ...(onAddSubtask ? [{ label: 'Add Subtask', icon: <Plus size={13} />, action: onAddSubtask, cls: '' }] : []),
    ...(onDelete ? [{ label: 'Delete', icon: <Trash2 size={13} />, action: onDelete, cls: 'text-[var(--danger)] hover:!bg-[var(--danger-light)]' }] : []),
  ];

  return (
    <div ref={ref} className="fixed z-[200] rounded-xl border border-[var(--border-color)] bg-[var(--background)] shadow-2xl py-1 min-w-[170px] context-menu-appear" style={{ left: mx, top: my }}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left hover:bg-[var(--sidebar-hover)] text-[var(--text-primary)] transition-colors ${item.cls}`}
          onClick={() => { item.action(); onClose(); }}
        >
          {item.icon}{item.label}
        </button>
      ))}
    </div>
  );
}

// ── Inline title editor ───────────────────────────────────────────────────────
function InlineTitle({ value, accent, onSave }: { value: string; accent: string; onSave: (v: string) => void }) {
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
        className="w-full text-[12px] font-medium rounded-md px-1.5 py-1 outline-none border text-[var(--text-primary)] bg-[var(--background)] resize-none overflow-hidden"
        style={{ borderColor: accent, lineHeight: '1.5' }}
      />
    );
  }

  return (
    <div
      className="text-[12px] font-medium leading-snug px-1 -mx-1 rounded cursor-text hover:bg-black/5 dark:hover:bg-white/5 transition-colors break-words"
      style={{ 
        color: 'var(--text-primary)',
        wordBreak: 'break-word',
        overflowWrap: 'anywhere'
      }}
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
      title="Click để chỉnh sửa tiêu đề"
    >
      {value || <span className="italic" style={{ color: 'var(--text-tertiary)' }}>Untitled</span>}
    </div>
  );
}

// ── Status badge for a task card ─────────────────────────────────────────────
const STATUS_DOTS: Record<string, string> = {
  Completed: '#34c759',
  'In process': '#ff9500',
  'In Process': '#ff9500',
  Stalled: '#af52de',
  Todo: '#8e8e93',
};

// ── Task card ────────────────────────────────────────────────────────────────
function MatrixCard({
  task,
  accent,
  onUpdateTask,
  onOpenDetail,
  onContextMenu,
}: {
  task: Task;
  accent: string;
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  onOpenDetail: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const deadline = task.estimate_deadline || task.end_date;
  const isDone = task.status === 'Completed';
  const dot = STATUS_DOTS[task.status] ?? '#8e8e93';

  return (
    <div
      className="group relative p-2.5 rounded-xl border transition-all hover:shadow-sm"
      style={{
        background: 'var(--card-bg-solid)',
        borderColor: 'var(--border-color)',
        opacity: isDone ? 0.55 : 1,
      }}
      onContextMenu={onContextMenu}
    >
      {/* Status dot + title row */}
      <div className="flex items-start gap-2">
        <button
          type="button"
          className="mt-[2px] shrink-0 w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition-colors"
          style={{ borderColor: isDone ? '#34c759' : dot, background: isDone ? '#34c759' : 'transparent' }}
          title={`Status: ${task.status}`}
          onClick={(e) => { e.stopPropagation(); onUpdateTask(task.id, { status: isDone ? 'Todo' : 'Completed' }); }}
        >
          {isDone && <CheckCircle2 size={9} className="text-white" />}
        </button>
        <div className="flex-1 min-w-0">
          <InlineTitle value={task.title} accent={accent} onSave={(v) => onUpdateTask(task.id, { title: v })} />
          {deadline && (
            <div className="flex items-center gap-1 mt-1 text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
              <Clock size={9} />
              {deadline}
            </div>
          )}
        </div>
        <button
          type="button"
          className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:bg-[var(--primary-light)] rounded text-[var(--text-tertiary)] hover:text-[var(--primary)]"
          onClick={(e) => { e.stopPropagation(); onOpenDetail(); }}
        >
          <ExternalLink size={11} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}

// ── Quick add input ──────────────────────────────────────────────────────────
function QuickAdd({ accent, onAdd }: { accent: string; onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const commit = () => {
    const t = val.trim();
    if (t) { onAdd(t); }
    setVal('');
    setOpen(false);
  };

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        className="flex items-center gap-1.5 w-full text-[11px] px-1.5 py-1.5 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] transition-colors mt-1"
        onClick={() => setOpen(true)}
      >
        <Plus size={12} strokeWidth={2.5} style={{ color: accent }} />
        Thêm task
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1.5 mt-2">
      <input
        ref={inputRef}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => { commit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { setVal(''); setOpen(false); } }}
        placeholder="Tên task..."
        className="flex-1 text-[12px] px-2 py-1.5 rounded-lg border outline-none bg-[var(--background)] text-[var(--text-primary)]"
        style={{ borderColor: accent }}
      />
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function EisenhowerMatrix({ tasks, onUpdateTask, onAddTask, onDeleteTask, onAddSubtask }: EisenhowerMatrixProps) {
  const [pages, setPages] = useState<Record<string, number>>({
    do: 1,
    schedule: 1,
    delegate: 1,
    eliminate: 1,
  });
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; taskId: string } | null>(null);

  const PAGE_SIZE = 3;

  const detailTask = detailTaskId ? tasks.find((t) => t.id === detailTaskId) ?? null : null;

  const quadrantTasks = useMemo(() =>
    QUADRANTS.map((q) => {
      const raw = tasks.filter((t) => q.test(t));
      // Build hierarchy within quadrant
      const qSet = new Set(raw.map(t => t.id));
      const cMap = new Map<string, Task[]>();
      const topLevel: Task[] = [];
      for (const t of raw) {
        if (t.parent_task_id && qSet.has(t.parent_task_id)) {
          const siblings = cMap.get(t.parent_task_id) || [];
          siblings.push(t);
          cMap.set(t.parent_task_id, siblings);
        } else {
          topLevel.push(t);
        }
      }
      const filtered: { task: Task; depth: number; isLast: boolean; chain: string[] }[] = [];
      const lastSet = new Set<string>();
      const walk = (list: Task[], depth: number, chain: string[]) => {
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (i === list.length - 1) lastSet.add(t.id);
          filtered.push({ task: t, depth, isLast: i === list.length - 1, chain });
          const kids = cMap.get(t.id);
          if (kids) walk(kids, depth + 1, [...chain, t.id]);
        }
      };
      walk(topLevel, 0, []);
      const page = pages[q.id] || 1;
      const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      const visibleTasks = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      
      return {
        ...q,
        allTasks: filtered,
        tasks: visibleTasks,
        currentPage: page,
        totalPages,
        lastChildSet: lastSet,
      };
    }),
    [tasks, pages]
  );

  const handleAddToQuadrant = useCallback((quadrantId: string, title: string) => {
    const partial: Partial<Task> = { title };
    // Map quadrant → priority + urgency hint (via estimate_deadline)
    if (quadrantId === 'do') {
      partial.priority = 'Important';
      // Mark as urgent: set estimate_deadline to today
      const today = new Date();
      const dmy = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
      partial.estimate_deadline = dmy;
    } else if (quadrantId === 'schedule') {
      partial.priority = 'Important';
      // No immediate deadline – not urgent
    } else if (quadrantId === 'delegate') {
      partial.priority = 'Normal';
      const today = new Date();
      const dmy = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
      partial.estimate_deadline = dmy;
    } else {
      partial.priority = 'Normal';
    }
    onAddTask?.(partial);
  }, [onAddTask]);

  return (
    <>
      <div className="flex-1 overflow-auto p-3 sm:p-5 pb-28">
        {/* Axis labels */}
        <div className="flex items-center justify-center mb-4 gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-3 py-1 rounded-full" style={{ background: 'rgba(255,59,48,0.08)', color: '#ff3b30' }}>
            <AlertTriangle size={11} /> Khẩn cấp ↔ Không khẩn cấp
          </div>
          <div className="text-[11px] font-semibold uppercase tracking-wider px-3 py-1 rounded-full" style={{ background: 'rgba(0,122,255,0.08)', color: 'var(--primary)' }}>
            Quan trọng ↕ Không quan trọng
          </div>
        </div>

        {/* 2×2 Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-h-[500px]">
          {quadrantTasks.map((q) => (
            <div
              key={q.id}
              className="flex flex-col rounded-2xl overflow-hidden"
              style={{ border: `1.5px solid ${q.border}`, background: q.bg }}
            >
              {/* Quadrant header */}
              <div className="flex items-start justify-between px-4 py-3 border-b" style={{ borderColor: q.border }}>
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span style={{ color: q.accent }}>{q.icon}</span>
                    <span className="text-[13px] font-bold" style={{ color: q.accent }}>{q.label}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded-full font-semibold" style={{ background: `${q.accent}22`, color: q.accent }}>
                      {q.allTasks.length}
                    </span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{q.subtitle}</p>
                  <p className="text-[11px] font-medium mt-0.5" style={{ color: q.accent }}>{q.description}</p>
                </div>
              </div>

              {/* Task list */}
              <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
                {q.allTasks.length === 0 ? (
                  <div className="text-center py-8 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                    Chưa có task nào
                  </div>
                ) : (
                  <>
                    {q.tasks.map(({ task, depth, isLast, chain }) => {
                      const guides: ('line' | 'last' | 'branch' | 'none')[] = [];
                      for (let gi = 0; gi < depth; gi++) {
                        if (gi === depth - 1) {
                          guides.push(isLast ? 'last' : 'branch');
                        } else {
                          guides.push(q.lastChildSet.has(chain[gi + 1]) ? 'none' : 'line');
                        }
                      }
                      return (
                        <div key={task.id} className="flex items-stretch">
                          {guides.map((g, i) => (
                            <div key={i} className="tree-guide shrink-0 relative" style={{ width: 18, minHeight: 32 }}>
                              {g === 'line' && <div className="tree-vline" style={{ left: 8 }} />}
                              {g === 'branch' && <><div className="tree-vline" style={{ left: 8 }} /><div className="tree-hline" style={{ left: 8, width: 10 }} /></>}
                              {g === 'last' && <><div className="tree-vline-half" style={{ left: 8 }} /><div className="tree-hline" style={{ left: 8, width: 10 }} /></>}
                            </div>
                          ))}
                          <div className="flex-1 min-w-0">
                            <MatrixCard
                              task={task}
                              accent={q.accent}
                              onUpdateTask={onUpdateTask}
                              onOpenDetail={() => setDetailTaskId(task.id)}
                              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setContextMenu({ x: e.clientX, y: e.clientY, taskId: task.id }); }}
                            />
                          </div>
                        </div>
                      );
                    })}

                    {/* Pagination Controls */}
                    {q.totalPages > 1 && (
                      <div className="flex items-center justify-between px-1 py-2 mt-1 border-t border-dashed" style={{ borderColor: `${q.accent}33` }}>
                        <div className="text-[10px] font-medium" style={{ color: q.accent }}>
                          Trang {q.currentPage} / {q.totalPages}
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={q.currentPage === 1}
                            onClick={() => setPages(prev => ({ ...prev, [q.id]: q.currentPage - 1 }))}
                            className="px-2 py-0.5 rounded text-[10px] font-bold transition-colors disabled:opacity-30"
                            style={{ background: `${q.accent}15`, color: q.accent }}
                          >
                            Trước
                          </button>
                          <button
                            type="button"
                            disabled={q.currentPage === q.totalPages}
                            onClick={() => setPages(prev => ({ ...prev, [q.id]: q.currentPage + 1 }))}
                            className="px-2 py-0.5 rounded text-[10px] font-bold transition-colors disabled:opacity-30"
                            style={{ background: `${q.accent}15`, color: q.accent }}
                          >
                            Sau
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
                <QuickAdd accent={q.accent} onAdd={(title) => handleAddToQuadrant(q.id, title)} />
              </div>
            </div>
          ))}
        </div>


        {/* Legend */}
        <div className="mt-4 text-center text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
          <span className="font-semibold">Urgency</span> = có deadline trong vòng 3 ngày tới. &nbsp;
          <span className="font-semibold">Important</span> = task có priority &ldquo;Important&rdquo;.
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
    </>
  );
}
