'use client';

import { useMemo, useState, useEffect, useCallback, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Sun,
  CalendarDays,
  CheckCircle2,
  Plus,
  ChevronsRight,
} from 'lucide-react';
import type { Task, ColumnConfig, AssignableUser } from '@/types';
import ProjectTaskTable from '@/components/ProjectTaskTable';
import { splitSmartBuckets, type SmartBucketKey } from '@/lib/task-buckets';

const PREVIEW_COUNT = 3;
const PAGE_SIZE = 10;

type SmartGroupedProjectViewProps = {
  tasks: Task[];
  onUpdateTask: (id: string, data: Partial<Task>) => void | Promise<void>;
  onDeleteTask: (id: string) => void;
  onBulkDeleteTasks?: (ids: string[]) => void;
  columns: ColumnConfig[];
  onColumnsChange: (cols: ColumnConfig[]) => void;
  rowHeight: 'compact' | 'default' | 'comfortable';
  projectNames: string[];
  focusTaskId?: string | null;
  onOpenDetail?: (id: string) => void;
  onAddRecordBelow?: (afterTaskId: string) => void;
  onUpdateCustomField?: (taskId: string, customKey: string, value: string) => void;
  onAddRecord?: () => void;
  onAddInBucket: (bucket: 'today' | 'upcoming') => void | Promise<void>;
  assignableUsers?: AssignableUser[];
  onAddSubtask?: (parentTaskId: string) => void;
  onReorderTasks?: (orderedIds: string[]) => void;
  workspaceId?: string;
  userId?: string;
  /** Hide the Completed section entirely (View Settings → Hide Completed). */
  hideCompleted?: boolean;
};

const BUCKET_META: Record<
  SmartBucketKey,
  {
    label: string;
    short: string;
    icon: ReactNode;
    accentColor: string;
    accentBg: string;
    urgencyRing?: string;
  }
> = {
  overdue: {
    label: 'Overdue',
    short: 'Past deadline — needs immediate attention',
    icon: <AlertTriangle size={14} strokeWidth={2.5} aria-hidden />,
    accentColor: 'var(--danger)',
    accentBg: 'color-mix(in srgb, var(--danger) 8%, transparent)',
    urgencyRing: 'color-mix(in srgb, var(--danger) 15%, transparent)',
  },
  today: {
    label: 'Today',
    short: 'Due or starting today',
    icon: <Sun size={14} strokeWidth={2} aria-hidden />,
    accentColor: 'var(--warning)',
    accentBg: 'color-mix(in srgb, var(--warning) 8%, transparent)',
  },
  upcoming: {
    label: 'Upcoming',
    short: 'Scheduled for later',
    icon: <CalendarDays size={14} strokeWidth={2} aria-hidden />,
    accentColor: 'var(--primary)',
    accentBg: 'color-mix(in srgb, var(--primary) 6%, transparent)',
  },
  completed: {
    label: 'Completed',
    short: 'Done',
    icon: <CheckCircle2 size={14} strokeWidth={2} aria-hidden />,
    accentColor: 'var(--success)',
    accentBg: 'color-mix(in srgb, var(--success) 6%, transparent)',
  },
};

type ExpandState = 'preview' | 'expanded' | 'paginated';

function BucketSection({
  bucketKey,
  list,
  meta,
  onAddInBucket,
  focusTaskId,
  children,
}: {
  bucketKey: SmartBucketKey;
  list: Task[];
  meta: (typeof BUCKET_META)[SmartBucketKey];
  onAddInBucket?: () => void;
  focusTaskId?: string | null;
  children: (visibleTasks: Task[]) => ReactNode;
}) {
  const [open, setOpen] = useState(bucketKey !== 'completed');
  const [expandState, setExpandState] = useState<ExpandState>('preview');
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!focusTaskId) return;
    const idx = list.findIndex((t) => t.id === focusTaskId);
    if (idx < 0) return;
    setOpen(true);
    if (idx < PREVIEW_COUNT) {
      return;
    }
    if (idx < PAGE_SIZE) {
      setExpandState('expanded');
      return;
    }
    setExpandState('paginated');
    setPage(Math.floor(idx / PAGE_SIZE));
  }, [focusTaskId, list]);

  const totalPages = Math.ceil(list.length / PAGE_SIZE);

  const visibleTasks = useMemo(() => {
    if (expandState === 'preview') return list.slice(0, PREVIEW_COUNT);
    if (expandState === 'expanded') return list.slice(0, PAGE_SIZE);
    const start = page * PAGE_SIZE;
    return list.slice(start, start + PAGE_SIZE);
  }, [list, expandState, page]);

  const hiddenCount = list.length - visibleTasks.length;
  const showSeeMore = expandState === 'preview' && list.length > PREVIEW_COUNT;
  const showPagination = expandState === 'paginated' && totalPages > 1;
  const showExpandToPagination = expandState === 'expanded' && list.length > PAGE_SIZE;

  return (
    <section
      className="min-w-0 rounded-2xl border transition-all overflow-hidden"
      style={{
        borderColor: open
          ? `color-mix(in srgb, ${meta.accentColor} 18%, var(--border-color))`
          : 'var(--border-color)',
        background: open ? meta.accentBg : 'transparent',
      }}
    >
      {/* Header */}
      <div
        className="flex flex-wrap items-center gap-2 py-2.5 px-3.5 cursor-pointer select-none transition-colors"
        style={{
          background: open
            ? `color-mix(in srgb, ${meta.accentColor} 5%, var(--card-bg-solid))`
            : 'var(--card-bg-solid)',
        }}
        onClick={() => setOpen((v) => !v)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setOpen((v) => !v); }}
      >
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-[var(--sidebar-hover)]"
          onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          aria-expanded={open}
        >
          {open ? <ChevronDown size={16} style={{ color: meta.accentColor }} /> : <ChevronRight size={16} style={{ color: meta.accentColor }} />}
          <span className="flex items-center" style={{ color: meta.accentColor }}>
            {meta.icon}
          </span>
          <span className="text-[13px] font-bold tracking-tight" style={{ color: meta.accentColor }}>
            {meta.label}
          </span>
        </button>

        {/* Count badge with urgency pulse for overdue */}
        <span
          className={`text-[11px] font-bold tabular-nums px-2.5 py-0.5 rounded-full ${
            bucketKey === 'overdue' && list.length > 0 ? 'adhd-pulse-badge' : ''
          }`}
          style={{
            background: `color-mix(in srgb, ${meta.accentColor} 12%, var(--sidebar-hover))`,
            color: meta.accentColor,
          }}
        >
          {list.length}
        </span>

        <span className="text-[11px] font-medium hidden sm:inline" style={{ color: 'var(--text-tertiary)' }}>
          {meta.short}
        </span>

        {onAddInBucket && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onAddInBucket(); }}
            className="ml-auto flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11px] font-semibold transition-colors border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]"
            style={{ color: meta.accentColor }}
          >
            <Plus size={13} strokeWidth={2.5} />
            <span className="hidden sm:inline">Add here</span>
          </button>
        )}
      </div>

      {/* Body */}
      {open && (
        <div className="px-1 pb-1">
          {list.length > 0 ? (
            <>
              {children(visibleTasks)}

              {/* "See more" button — reveals first 10 */}
              {showSeeMore && (
                <button
                  type="button"
                  onClick={() => setExpandState('expanded')}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 text-[12px] font-semibold rounded-xl mt-1 transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ color: meta.accentColor }}
                >
                  <ChevronsRight size={14} />
                  See more ({hiddenCount} hidden)
                </button>
              )}

              {/* "Show all with pages" button */}
              {showExpandToPagination && (
                <button
                  type="button"
                  onClick={() => { setExpandState('paginated'); setPage(0); }}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 text-[12px] font-semibold rounded-xl mt-1 transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ color: meta.accentColor }}
                >
                  <ChevronsRight size={14} />
                  Show all {list.length} tasks ({list.length - PAGE_SIZE} more)
                </button>
              )}

              {/* Pagination controls */}
              {showPagination && (
                <div className="flex items-center justify-center gap-3 py-2 mt-1">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium rounded-lg transition-colors disabled:opacity-30 hover:bg-[var(--sidebar-hover)]"
                    style={{ color: meta.accentColor }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <span className="text-[11px] font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {page + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    className="flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium rounded-lg transition-colors disabled:opacity-30 hover:bg-[var(--sidebar-hover)]"
                    style={{ color: meta.accentColor }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}

              {/* Collapse back to preview */}
              {expandState !== 'preview' && (
                <button
                  type="button"
                  onClick={() => { setExpandState('preview'); setPage(0); }}
                  className="w-full flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium rounded-lg mt-0.5 transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Collapse
                </button>
              )}
            </>
          ) : (
            <div
              className="rounded-xl border border-dashed border-[var(--border-color)] py-6 text-center text-[12px] font-medium mx-2 my-2"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {bucketKey === 'overdue'
                ? 'No overdue tasks. Great job staying on track!'
                : bucketKey === 'today'
                  ? 'Nothing due today. Enjoy a clear schedule!'
                  : bucketKey === 'upcoming'
                    ? 'No upcoming tasks scheduled.'
                    : 'No completed tasks yet.'}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function SmartGroupedProjectView({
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
  onAddInBucket,
  assignableUsers,
  onAddSubtask,
  onReorderTasks,
  workspaceId,
  userId,
  hideCompleted = false,
}: SmartGroupedProjectViewProps) {
  const buckets = useMemo(() => splitSmartBuckets(tasks), [tasks]);

  const sections: SmartBucketKey[] = hideCompleted
    ? ['overdue', 'today', 'upcoming']
    : ['overdue', 'today', 'upcoming', 'completed'];

  const handleAddInBucket = useCallback(
    (key: SmartBucketKey) => {
      if (key === 'overdue' || key === 'today') return () => void onAddInBucket('today');
      if (key === 'upcoming') return () => void onAddInBucket('upcoming');
      return undefined;
    },
    [onAddInBucket],
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <div className="flex-1 overflow-y-auto min-h-0 px-3 sm:px-4 pb-28 space-y-3 pt-3">
        {/* ADHD motivational micro-summary */}
        {buckets.overdue.length === 0 && buckets.today.length === 0 && (
          <div
            className="flex items-center gap-2.5 px-4 py-3 rounded-2xl border border-[var(--border-color)]"
            style={{ background: 'color-mix(in srgb, var(--success) 5%, var(--card-bg-solid))' }}
          >
            <CheckCircle2 size={18} style={{ color: 'var(--success)' }} />
            <span className="text-[13px] font-semibold" style={{ color: 'var(--success)' }}>
              All clear! No overdue or due-today tasks.
            </span>
          </div>
        )}

        {sections.map((key) => {
          const list = buckets[key];
          const meta = BUCKET_META[key];

          return (
            <BucketSection
              key={key}
              bucketKey={key}
              list={list}
              meta={meta}
              onAddInBucket={handleAddInBucket(key)}
              focusTaskId={focusTaskId}
            >
              {(visibleTasks) => (
                <ProjectTaskTable
                  tasks={visibleTasks}
                  onUpdateTask={onUpdateTask}
                  onDeleteTask={onDeleteTask}
                  onBulkDeleteTasks={onBulkDeleteTasks}
                  columns={columns}
                  onColumnsChange={onColumnsChange}
                  rowHeight={rowHeight}
                  projectNames={projectNames}
                  focusTaskId={focusTaskId}
                  onOpenDetail={onOpenDetail}
                  onAddRecordBelow={onAddRecordBelow}
                  onUpdateCustomField={onUpdateCustomField}
                  onAddRecord={onAddRecord}
                  assignableUsers={assignableUsers}
                  scrollMode="content"
                  onAddSubtask={onAddSubtask}
                  onReorderTasks={onReorderTasks}
                  workspaceId={workspaceId}
                  userId={userId}
                />
              )}
            </BucketSection>
          );
        })}
      </div>
    </div>
  );
}
