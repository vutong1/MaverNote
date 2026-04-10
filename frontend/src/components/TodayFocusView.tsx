'use client';

import type React from 'react';
import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CalendarDays,
  Clock3,
  Tag,
  Flame,
  Plus,
  ChevronLeft,
  Bell,
} from 'lucide-react';
import type { Task, Reminder } from '@/types';
import { isOverdueBucket, isTodayBucket, formatDateDMY } from '@/lib/task-buckets';
import ReminderEditor from '@/components/ReminderEditor';

const PREVIEW_COUNT = 5;

type TodayFocusViewProps = {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void | Promise<void>;
  onOpenDetail?: (id: string) => void;
  onCreateTask?: (task: Partial<Task>) => void | Promise<void>;
};

function InlineTaskAdd({
  onAdd,
  defaultData,
}: {
  onAdd: (data: Partial<Task>) => void;
  defaultData?: Partial<Task>;
}) {
  const [adding, setAdding] = useState(false);
  const [val, setVal] = useState('');

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="w-full flex items-center gap-2 mt-1 py-2 px-6 text-[13px] font-medium transition-colors hover:bg-[var(--sidebar-hover)] rounded-lg group"
        style={{ color: 'var(--text-tertiary)' }}
      >
        <Plus size={14} className="text-[var(--primary)] shrink-0 transition-transform group-hover:scale-110" />
        <span className="group-hover:text-[var(--primary)] transition-colors">Thêm nhiệm vụ</span>
      </button>
    );
  }

  const submit = () => {
    if (val.trim()) {
      onAdd({ title: val.trim(), ...defaultData });
    }
    setVal('');
    setAdding(false);
  };

  return (
    <div className="mx-6 mt-2 mb-2 p-3 rounded-xl border focus-within:ring-1 focus-within:ring-[var(--primary)] focus-within:border-[var(--primary)] transition-all" style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)' }}>
      <input
        autoFocus
        value={val}
        onChange={e => setVal(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') submit();
          else if (e.key === 'Escape') setAdding(false);
        }}
        placeholder="Tên công việc (có thể kèm NLP như: họp lúc 3h chiều)"
        className="w-full bg-transparent text-[13px] font-medium outline-none placeholder:font-normal"
        style={{ color: 'var(--text-primary)' }}
      />
      <div className="flex justify-end gap-2 mt-3">
        <button
          type="button"
          onClick={() => setAdding(false)}
          className="px-3 py-1.5 text-[11px] font-medium rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-secondary)' }}
        >
          Hủy
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={!val.trim()}
          className="px-3 py-1.5 text-[11px] font-semibold rounded-lg text-white transition-opacity disabled:opacity-50"
          style={{ background: 'var(--primary)' }}
        >
          Thêm nhiệm vụ
        </button>
      </div>
    </div>
  );
}

const PRIORITY_CONFIG: Record<string, { label: string; color: string; dot: string }> = {
  Important: { label: 'Important', color: 'var(--danger)', dot: '#ef4444' },
  Normal: { label: 'Normal', color: 'var(--success)', dot: '#22c55e' },
  Low: { label: 'Low', color: 'var(--text-tertiary)', dot: '#94a3b8' },
};

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  'In process': { label: 'In process', color: 'var(--warning)' },
  Stalled: { label: 'Stalled', color: 'var(--purple)' },
  Todo: { label: 'Todo', color: 'var(--text-tertiary)' },
  Completed: { label: 'Completed', color: 'var(--success)' },
};

// Todoist-style task row
function TaskRow({
  task,
  onOpen,
  onQuickComplete,
  onOpenReminder,
  isOverdue,
  onCreateTask,
}: {
  task: Task;
  onOpen: () => void;
  onQuickComplete: (e: React.MouseEvent) => void;
  onOpenReminder: (e: React.MouseEvent, task: Task) => void;
  isOverdue?: boolean;
  onCreateTask?: (task: Partial<Task>) => void | Promise<void>;
}) {
  const [hovered, setHovered] = useState(false);
  const isDone = task.status === 'Completed';
  const pConf = PRIORITY_CONFIG[task.priority] ?? PRIORITY_CONFIG.Normal;
  const sConf = STATUS_CONFIG[task.status] ?? STATUS_CONFIG.Todo;

  return (
    <div
      className="group flex items-start gap-3 py-2.5 px-1 border-b transition-colors cursor-pointer"
      style={{
        borderColor: 'var(--border-color)',
        background: hovered ? 'var(--row-hover)' : 'transparent',
        borderRadius: hovered ? '8px' : undefined,
        borderBottomColor: 'var(--border-color)',
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onOpen}
      role="button"
    >
      {/* Checkbox */}
      <button
        type="button"
        className="mt-0.5 shrink-0 transition-transform hover:scale-110"
        style={{
          color: isDone ? 'var(--success)' : isOverdue ? 'var(--danger)' : pConf.dot,
        }}
        aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
        onClick={(e) => {
          e.stopPropagation();
          onQuickComplete(e);
        }}
      >
        {isDone ? (
          <CheckCircle2 size={18} strokeWidth={2} />
        ) : (
          <Circle size={18} strokeWidth={1.5} />
        )}
      </button>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div
          className="text-[14px] font-medium leading-snug"
          style={{
            color: isDone ? 'var(--text-tertiary)' : 'var(--text-primary)',
            textDecoration: isDone ? 'line-through' : 'none',
          }}
        >
          {task.title}
        </div>

        {/* Meta row */}
        {(task.estimate_deadline || task.work_for || task.time_to_do || task.status !== 'Todo') && (
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            {/* Deadline */}
            {task.estimate_deadline && (
              <span
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: isOverdue ? 'var(--danger)' : 'var(--text-tertiary)' }}
              >
                <CalendarDays size={10} strokeWidth={2} />
                {task.estimate_deadline}
                {isOverdue && <Flame size={10} />}
              </span>
            )}

            {/* Status (only if not Todo) */}
            {task.status !== 'Todo' && (
              <span
                className="text-[11px] font-medium"
                style={{ color: sConf.color }}
              >
                {sConf.label}
              </span>
            )}

            {/* Time estimate */}
            {task.time_to_do && (
              <span
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--text-tertiary)' }}
              >
                <Clock3 size={10} strokeWidth={2} />
                {task.time_to_do}
              </span>
            )}

            {/* Project */}
            {task.work_for && (
              <span
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--primary)' }}
              >
                <Tag size={10} strokeWidth={2} />
                {task.work_for}
              </span>
            )}
            
            {/* Reminders */}
            {task.reminders && task.reminders.length > 0 && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onOpenReminder(e, task); }}
                className="flex items-center gap-1 text-[11px] font-medium text-[var(--primary)] hover:underline"
                title="Edit reminders"
              >
                <Bell size={10} strokeWidth={2} />
                {task.reminders.length}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Action buttons on hover */}
      <div className="shrink-0 mt-1 flex flex-col items-end gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onCreateTask?.({ work_for: task.work_for, category_id: task.category_id }); }}
            className="text-[var(--text-tertiary)] hover:text-[var(--primary)] transition-colors p-1 hover:bg-[var(--primary-light)] rounded-lg"
            title="Thêm nhiệm vụ mới"
            aria-label="Thêm nhiệm vụ mới"
          >
            <Plus size={14} strokeWidth={2.5} />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenReminder(e, task); }}
            className="text-[var(--text-tertiary)] hover:text-[var(--primary)] transition-colors p-1 hover:bg-[var(--primary-light)] rounded-lg"
            title="Add reminder"
            aria-label="Add reminder"
          >
            <Bell size={13} />
          </button>
        </div>
        <div
          className="w-2 h-2 rounded-full transition-colors mr-1"
          style={{ background: pConf.dot }}
          title={`${pConf.label} priority`}
        />
      </div>
    </div>
  );
}

// Section container (Todoist-style collapsible)
function Section({
  title,
  icon,
  accentColor,
  tasks,
  defaultOpen = true,
  onOpenDetail,
  onUpdateTask,
  isOverdue = false,
  emptyText = 'No tasks here.',
  onCreateTask,
  defaultTaskData,
  onOpenReminder,
}: {
  title: string;
  icon: React.ReactNode;
  accentColor: string;
  tasks: Task[];
  defaultOpen?: boolean;
  onOpenDetail?: (id: string) => void;
  onUpdateTask: (id: string, data: Partial<Task>) => void | Promise<void>;
  isOverdue?: boolean;
  emptyText?: string;
  onCreateTask?: (task: Partial<Task>) => void | Promise<void>;
  defaultTaskData?: Partial<Task>;
  onOpenReminder: (e: React.MouseEvent, task: Task) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [showAll, setShowAll] = useState(false);

  // Build hierarchy within bucket
  const { orderedTasks, lastChildSet: bucketLastSet } = useMemo(() => {
    const taskSet = new Set(tasks.map(t => t.id));
    const cMap = new Map<string, Task[]>();
    const topLevel: Task[] = [];
    for (const t of tasks) {
      if (t.parent_task_id && taskSet.has(t.parent_task_id)) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: { task: Task; depth: number; isLast: boolean; chain: string[] }[] = [];
    const lSet = new Set<string>();
    const walk = (list: Task[], depth: number, chain: string[]) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (i === list.length - 1) lSet.add(t.id);
        ordered.push({ task: t, depth, isLast: i === list.length - 1, chain });
        const kids = cMap.get(t.id);
        if (kids) walk(kids, depth + 1, [...chain, t.id]);
      }
    };
    walk(topLevel, 0, []);
    return { orderedTasks: ordered, lastChildSet: lSet };
  }, [tasks]);

  const visible = showAll ? orderedTasks : orderedTasks.slice(0, PREVIEW_COUNT);
  const hiddenCount = orderedTasks.length - visible.length;

  return (
    <div className="mb-6">
      {/* Section header */}
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 mb-1 py-1 rounded-lg transition-colors hover:bg-[var(--sidebar-hover)] px-1"
      >
        <span style={{ color: accentColor }}>
          {open ? <ChevronDown size={14} strokeWidth={2.5} /> : <ChevronRight size={14} strokeWidth={2.5} />}
        </span>
        <span style={{ color: accentColor }} className="flex items-center">
          {icon}
        </span>
        <span
          className="text-[13px] font-bold tracking-tight"
          style={{ color: accentColor }}
        >
          {title}
        </span>
        <span
          className="ml-1 text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full"
          style={{
            background: `color-mix(in srgb, ${accentColor} 12%, var(--sidebar-hover))`,
            color: accentColor,
          }}
        >
          {tasks.length}
        </span>
      </button>

      {open && (
        <div className="pl-0.5">
          {tasks.length === 0 ? (
            <p
              className="text-[13px] py-4 pl-6"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {emptyText}
            </p>
          ) : (
            <>
              {visible.map(({ task: t, depth, isLast, chain }) => {
                const guides: ('line' | 'last' | 'branch' | 'none')[] = [];
                for (let gi = 0; gi < depth; gi++) {
                  if (gi === depth - 1) {
                    guides.push(isLast ? 'last' : 'branch');
                  } else {
                    guides.push(bucketLastSet.has(chain[gi + 1]) ? 'none' : 'line');
                  }
                }
                return (
                  <div key={t.id} className="flex items-stretch">
                    {guides.map((g, i) => (
                      <div key={i} className="tree-guide shrink-0 relative" style={{ width: 20, minHeight: 36 }}>
                        {g === 'line' && <div className="tree-vline" style={{ left: 9 }} />}
                        {g === 'branch' && <><div className="tree-vline" style={{ left: 9 }} /><div className="tree-hline" style={{ left: 9, width: 11 }} /></>}
                        {g === 'last' && <><div className="tree-vline-half" style={{ left: 9 }} /><div className="tree-hline" style={{ left: 9, width: 11 }} /></>}
                      </div>
                    ))}
                    <div className="flex-1 min-w-0">
                      <TaskRow
                        task={t}
                        isOverdue={isOverdue}
                        onOpen={() => onOpenDetail?.(t.id)}
                        onOpenReminder={onOpenReminder}
                        onQuickComplete={() =>
                          void onUpdateTask(t.id, {
                            status: t.status === 'Completed' ? 'Todo' : 'Completed',
                          })
                        }
                        onCreateTask={onCreateTask}
                      />
                    </div>
                  </div>
                );
              })}

              {hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="w-full text-left py-2 pl-6 text-[12px] font-medium transition-colors hover:bg-[var(--sidebar-hover)] rounded-lg"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  + {hiddenCount} more task{hiddenCount !== 1 ? 's' : ''}…
                </button>
              )}

              {showAll && tasks.length > PREVIEW_COUNT && (
                <button
                  type="button"
                  onClick={() => setShowAll(false)}
                  className="w-full text-left py-2 pl-6 text-[12px] font-medium transition-colors hover:bg-[var(--sidebar-hover)] rounded-lg"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Show less
                </button>
              )}
            </>
          )}

          {onCreateTask && (
            <InlineTaskAdd onAdd={onCreateTask} defaultData={defaultTaskData} />
          )}
        </div>
      )}
    </div>
  );
}

export default function TodayFocusView({ tasks, onUpdateTask, onOpenDetail, onCreateTask }: TodayFocusViewProps) {
  const [now, setNow] = useState(() => new Date());
  
  const [reminderState, setReminderState] = useState<{ anchorEl: HTMLElement | null, taskId: string | null }>({ anchorEl: null, taskId: null });

  const prevDay = () => setNow(d => { const n = new Date(d); n.setDate(n.getDate() - 1); return n; });
  const nextDay = () => setNow(d => { const n = new Date(d); n.setDate(n.getDate() + 1); return n; });
  const goToday = () => setNow(new Date());

  const handleOpenReminder = (e: React.MouseEvent, task: Task) => {
    setReminderState({ anchorEl: e.currentTarget as HTMLElement, taskId: task.id });
  };

  const { overdueTasks, workingTasks, todoTasks, upcomingTasks } = useMemo(() => {
    const uncompleted = tasks.filter(t => t.status !== 'Completed');
    
    const overdue = uncompleted.filter(t => isOverdueBucket(t, now));
    const working = uncompleted.filter(
      t => !isOverdueBucket(t, now) && (t.status === 'In process' || t.status === 'Stalled'),
    );
    const todo = uncompleted.filter(
      t => !isOverdueBucket(t, now) && t.status === 'Todo' && isTodayBucket(t, now),
    );
    const upcoming = uncompleted.filter(
      t => !isOverdueBucket(t, now) && t.status === 'Todo' && !isTodayBucket(t, now)
    );
    
    // Sort upcoming tasks roughly by deadline
    upcoming.sort((a,b) => {
       const da = a.estimate_deadline || '9999';
       const db = b.estimate_deadline || '9999';
       return da.localeCompare(db);
    });

    return { overdueTasks: overdue, workingTasks: working, todoTasks: todo, upcomingTasks: upcoming };
  }, [tasks, now]);

  const totalItems = overdueTasks.length + workingTasks.length + todoTasks.length + upcomingTasks.length;

  // Today's date label
  const todayLabel = useMemo(() => {
    return new Intl.DateTimeFormat('vi-VN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(now);
  }, [now]);

  return (
    <div className="flex-1 overflow-auto min-h-0">
      <div className="max-w-2xl mx-auto px-6 py-8 pb-32">

        <div className="mb-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1
                className="text-[28px] font-bold tracking-tight"
                style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}
              >
                To-do List
              </h1>
              <div className="flex items-center gap-2 mt-0.5">
                <p
                  className="text-[13px] font-medium capitalize"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {todayLabel}
                </p>
                <div className="flex items-center gap-0.5 ml-1">
                  <button type="button" onClick={prevDay} className="p-1 rounded hover:bg-[var(--sidebar-hover)] transition-colors text-mav-secondary">
                    <ChevronLeft size={14} />
                  </button>
                  <button type="button" onClick={goToday} className="px-2 py-0.5 text-[10px] font-semibold rounded hover:bg-[var(--sidebar-hover)] transition-colors text-mav-secondary uppercase">
                    Today
                  </button>
                  <button type="button" onClick={nextDay} className="p-1 rounded hover:bg-[var(--sidebar-hover)] transition-colors text-mav-secondary">
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </div>
            
            {totalItems > 0 && (
              <div
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold shrink-0"
                style={{
                  background: 'var(--primary-light)',
                  color: 'var(--primary)',
                }}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
                  <path d="M20 2v4" />
                  <path d="M22 4h-4" />
                  <circle cx="4" cy="20" r="2" />
                </svg>
                {totalItems} task{totalItems !== 1 ? 's' : ''} need attention
              </div>
            )}
          </div>
        </div>

        {/* Zero state */}
        {totalItems === 0 && (
          <div
            className="rounded-2xl border py-12 px-6 text-center"
            style={{
              borderColor: 'color-mix(in srgb, var(--success) 20%, var(--border-color))',
              background: 'color-mix(in srgb, var(--success) 4%, var(--card-bg-solid))',
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mx-auto mb-3" aria-hidden="true" style={{ color: 'var(--success)' }}>
              <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
              <path d="M20 2v4" />
              <path d="M22 4h-4" />
              <circle cx="4" cy="20" r="2" />
            </svg>
            <p
              className="text-[16px] font-bold flex items-center justify-center gap-2"
              style={{ color: 'var(--success)' }}
            >
              All caught up!
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
            </p>
            <p
              className="text-[13px] mt-1.5 max-w-xs mx-auto leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              No overdue, in-progress, or due-today tasks. Use the Quick Capture bar below to add something new.
            </p>
          </div>
        )}

        {/* Overdue */}
        {overdueTasks.length > 0 && (
          <Section
            title="Overdue"
            icon={<AlertTriangle size={13} strokeWidth={2.5} />}
            accentColor="var(--danger)"
            tasks={overdueTasks}
            defaultOpen={true}
            onOpenDetail={onOpenDetail}
            onUpdateTask={onUpdateTask}
            isOverdue
            emptyText="Nothing overdue. You're on track!"
            onOpenReminder={handleOpenReminder}
          />
        )}

        {/* In progress / Stalled */}
        <Section
          title="In Progress"
          icon={
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
            </svg>
          }
          accentColor="var(--warning)"
          tasks={workingTasks}
          defaultOpen={true}
          onOpenDetail={onOpenDetail}
          onUpdateTask={onUpdateTask}
          emptyText="No active tasks right now."
          onOpenReminder={handleOpenReminder}
        />

        {/* To do today */}
        <Section
          title="To do today"
          icon={
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
            </svg>
          }
          accentColor="var(--primary)"
          tasks={todoTasks}
          defaultOpen={true}
          onOpenDetail={onOpenDetail}
          onUpdateTask={onUpdateTask}
          onCreateTask={onCreateTask}
          defaultTaskData={{ estimate_deadline: formatDateDMY(now), priority: 'Normal' }}
          emptyText="No tasks scheduled for this day."
          onOpenReminder={handleOpenReminder}
        />

        {/* Upcoming */}
        <Section
          title="Upcoming"
          icon={<CalendarDays size={13} strokeWidth={2.5} />}
          accentColor="var(--text-secondary)"
          tasks={upcomingTasks}
          defaultOpen={true}
          onOpenDetail={onOpenDetail}
          onUpdateTask={onUpdateTask}
          onCreateTask={onCreateTask}
          defaultTaskData={{ estimate_deadline: 'ngày mai', priority: 'Normal' }}
          emptyText="No upcoming tasks."
          onOpenReminder={handleOpenReminder}
        />
        
        {reminderState.taskId && (
          <ReminderEditor
            reminders={tasks.find(t => t.id === reminderState.taskId)?.reminders || []}
            anchorEl={reminderState.anchorEl}
            onClose={() => setReminderState({ anchorEl: null, taskId: null })}
            onSave={(rems) => onUpdateTask(reminderState.taskId!, { reminders: rems })}
          />
        )}
      </div>
    </div>
  );
}
