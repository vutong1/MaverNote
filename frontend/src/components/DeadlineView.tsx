'use client';

import { useState, useMemo } from 'react';
import { Task } from '@/types';
import { parseTaskDate, midnight } from '@/lib/task-buckets';
import { CalendarClock, AlertTriangle, CheckCircle2, Clock, Calendar, AlertCircle, Circle } from 'lucide-react';
import TaskDetailModal from '@/components/TaskDetailModal';

interface DeadlineViewProps {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void;
}

export default function DeadlineView({ tasks, onUpdateTask }: DeadlineViewProps) {
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const now = midnight(new Date());

  const sortedTasks = useMemo(() => {
    const base = [...tasks].sort((a, b) => {
      if (a.status === 'Completed' && b.status !== 'Completed') return 1;
      if (a.status !== 'Completed' && b.status === 'Completed') return -1;
      const da = parseTaskDate(a.estimate_deadline || a.end_date) || new Date(9999, 11, 31);
      const db = parseTaskDate(b.estimate_deadline || b.end_date) || new Date(9999, 11, 31);
      return da.getTime() - db.getTime();
    });
    // Build hierarchy
    const taskSet = new Set(base.map(t => t.id));
    const cMap = new Map<string, Task[]>();
    const topLevel: Task[] = [];
    for (const t of base) {
      if (t.parent_task_id && taskSet.has(t.parent_task_id)) {
        const siblings = cMap.get(t.parent_task_id) || [];
        siblings.push(t);
        cMap.set(t.parent_task_id, siblings);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: { task: Task; depth: number; isLast: boolean; chain: string[] }[] = [];
    const lastSet = new Set<string>();
    const walk = (list: Task[], depth: number, chain: string[]) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (i === list.length - 1) lastSet.add(t.id);
        ordered.push({ task: t, depth, isLast: i === list.length - 1, chain });
        const kids = cMap.get(t.id);
        if (kids) walk(kids, depth + 1, [...chain, t.id]);
      }
    };
    walk(topLevel, 0, []);
    return { items: ordered, lastChildSet: lastSet };
  }, [tasks]);

  const detailTask = detailTaskId ? tasks.find(t => t.id === detailTaskId) : null;

  return (
    <div className="flex-1 overflow-auto p-4 sm:p-6 pb-28 bg-[var(--background)]">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2 text-[var(--text-primary)]">
              <CalendarClock className="text-[var(--primary)]" size={22} />
              Deadlines Timeline
            </h1>
            <p className="text-sm text-[var(--text-tertiary)] mt-1">Sorted by due date — urgent tasks (within 7 days) are highlighted.</p>
          </div>
        </header>

        {tasks.length === 0 && (
          <div className="flex flex-col items-center justify-center py-24 gap-3" style={{ color: 'var(--text-tertiary)' }}>
            <CalendarClock size={40} strokeWidth={1.2} style={{ opacity: 0.35 }} />
            <p className="text-[14px] font-medium" style={{ color: 'var(--text-secondary)' }}>No tasks yet</p>
            <p className="text-[13px]">Add tasks with a deadline to see them here.</p>
          </div>
        )}

        <div className="space-y-3">
          {sortedTasks.items.map(({ task, depth, isLast, chain }) => {
            const deadline = parseTaskDate(task.estimate_deadline || task.end_date);
            if (!deadline) return null;

            const diffDays = Math.ceil((deadline.getTime() - now.getTime()) / 86_400_000);
            const isCompleted = task.status === 'Completed';
            const isUrgent = diffDays <= 7 && !isCompleted;
            const isOverdue = diffDays < 0 && !isCompleted;

            // Build tree guides
            const guides: ('line' | 'last' | 'branch' | 'none')[] = [];
            for (let i = 0; i < depth; i++) {
              if (i === depth - 1) {
                guides.push(isLast ? 'last' : 'branch');
              } else {
                guides.push(sortedTasks.lastChildSet.has(chain[i + 1]) ? 'none' : 'line');
              }
            }

            return (
              <div key={task.id} className="flex items-stretch">
                {guides.map((g, i) => (
                  <div key={i} className="tree-guide">
                    {g === 'line' && <div className="tree-vline" />}
                    {g === 'branch' && <><div className="tree-tee-top" /><div className="tree-tee-bend" /><div className="tree-tee-bottom" /></>}
                    {g === 'last' && <><div className="tree-elbow-top" /><div className="tree-elbow-bend" /></>}
                  </div>
                ))}
                <div className="flex-1 min-w-0 group flex items-center gap-4">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateTask(task.id, { status: isCompleted ? 'Todo' : 'Completed' });
                  }}
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all border-2 ${
                    isCompleted 
                      ? 'bg-green-100 text-green-600 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-800' 
                      : isUrgent 
                        ? 'bg-red-100 text-red-600 border-red-200 dark:bg-red-900/30 dark:border-red-900/30' 
                        : 'bg-[var(--card-bg-solid)] text-[var(--text-tertiary)] border-[var(--border-color)] hover:text-[var(--primary)] hover:border-[var(--primary)]'
                  } shadow-sm hover:scale-110 active:scale-95`}
                  title={isCompleted ? "Mark as TODO" : "Mark as Done"}
                >
                  {isCompleted ? <CheckCircle2 size={22} /> : isUrgent ? <AlertTriangle size={20} /> : <Circle size={20} />}
                </button>

                <div
                  onClick={() => setDetailTaskId(task.id)}
                  className={`flex-1 flex items-center gap-4 p-4 rounded-2xl border transition-all cursor-pointer hover:shadow-md ${
                    isUrgent ? 'bg-red-50/50 dark:bg-red-900/10 border-red-200 dark:border-red-900/30' : 'bg-[var(--card-bg-solid)] border-[var(--border-color)]'
                  } ${isCompleted ? 'opacity-60' : 'opacity-100'}`}
                >

                <div className="flex-1 min-w-0">
                  <h3 className={`text-[14px] font-semibold truncate ${isCompleted ? 'line-through text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`}>
                    {task.title}
                  </h3>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-[11px] font-mono text-[var(--text-tertiary)]">#{task.task_number}</span>
                    <div className={`flex items-center gap-1.5 text-[12px] font-medium tabular-nums ${isOverdue ? 'text-red-500' : isUrgent ? 'text-orange-500' : 'text-[var(--text-secondary)]'}`} title={task.estimate_deadline || task.end_date || ''}>
                      <Calendar size={13} />
                      {(() => {
                        const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
                        const today = midnight(new Date());
                        const d = midnight(deadline);
                        const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
                        if (diff === 0) return 'Today';
                        if (diff === 1) return 'Tomorrow';
                        if (diff === -1) return 'Yesterday';
                        const sameYear = deadline.getFullYear() === today.getFullYear();
                        return sameYear
                          ? `${deadline.getDate()} ${MONTHS[deadline.getMonth()]}`
                          : `${deadline.getDate()} ${MONTHS[deadline.getMonth()]} ${String(deadline.getFullYear()).slice(-2)}`;
                      })()}
                    </div>
                    {isUrgent && (
                      <div className="flex items-center gap-1 text-[11px] font-bold text-red-500 uppercase tracking-tighter">
                        {isOverdue ? <AlertTriangle size={12} /> : <AlertCircle size={12} />}
                        {isOverdue ? 'Overdue' : `${diffDays}d left`}
                      </div>
                    )}
                  </div>
                </div>

                <div className="hidden sm:block shrink-0">
                  <span className={`text-[10px] px-2 py-1 rounded-md font-bold uppercase tracking-wider ${
                    task.priority === 'Important' || isUrgent ? 'bg-red-100 text-red-600 dark:bg-red-900/40' : 'bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]'
                  }`}>
                    {(isUrgent ? 'Important' : task.priority) || 'Normal'}
                  </span>
                </div>
              </div>
            </div>
            </div>
            );
          })}
        </div>
      </div>

      {detailTask && (
        <TaskDetailModal
          task={detailTask}
          onClose={() => setDetailTaskId(null)}
          onUpdateTask={onUpdateTask}
        />
      )}
    </div>
  );
}
