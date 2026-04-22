import type { Task } from '@/types';

/** Parse DD/MM/YYYY → Date (local midnight), returns null on failure. */
export function parseTaskDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const parts = s.split('/');
  if (parts.length !== 3) return null;
  const [d, m, y] = parts.map(Number);
  if (!d || !m || !y) return null;
  const dt = new Date(y, m - 1, d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function midnight(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function dayCmp(a: Date, b: Date): number {
  return midnight(a).getTime() - midnight(b).getTime();
}

/** Format a Date as DD/MM/YYYY in local timezone. */
export function formatDateDMY(date: Date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

/** Today as DD/MM/YYYY in local timezone. */
export function formatTodayDMY(): string {
  return formatDateDMY(new Date());
}

/** Tomorrow as DD/MM/YYYY — used so "Add to Upcoming" tasks don't land in Today bucket. */
export function formatTomorrowDMY(): string {
  const t = new Date();
  t.setDate(t.getDate() + 1);
  return formatDateDMY(t);
}

/** Current date+time in Vietnam timezone (UTC+7) as "DD/MM/YYYY HH:mm". */
export function formatVnNow(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const d = String(vn.getUTCDate()).padStart(2, '0');
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const y = vn.getUTCFullYear();
  const h = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${d}/${m}/${y} ${h}:${mi}`;
}

/** Vietnam date only "DD/MM/YYYY" shifted to UTC+7. */
export function formatVnTodayDMY(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${String(vn.getUTCDate()).padStart(2, '0')}/${String(vn.getUTCMonth() + 1).padStart(2, '0')}/${vn.getUTCFullYear()}`;
}

/** Vietnam tomorrow "DD/MM/YYYY" shifted to UTC+7. */
export function formatVnTomorrowDMY(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000);
  return `${String(vn.getUTCDate()).padStart(2, '0')}/${String(vn.getUTCMonth() + 1).padStart(2, '0')}/${vn.getUTCFullYear()}`;
}

/** True when a task is strictly overdue (deadline/end passed, or flagged overdue). */
export function isOverdueBucket(task: Task, now: Date = new Date()): boolean {
  if (task.status === 'Completed') return false;
  if (task.overdue === 'Overdue') return true;
  const due = parseTaskDate(task.estimate_deadline) ?? parseTaskDate(task.end_date);
  if (!due) return false;
  
  const midNow = midnight(now);
  const diffDays = Math.ceil((due.getTime() - midNow.getTime()) / 86_400_000);
  
  // User request: Tasks within 1 week should be prioritized/flagged as urgent/overdue
  return diffDays <= 7;
}

/** True when a task needs attention today (due today, or starts today) but is NOT overdue. */
export function isTodayBucket(task: Task, now: Date = new Date()): boolean {
  if (task.status === 'Completed') return false;
  if (isOverdueBucket(task, now)) return false;
  const stStr = task.start_datetime ? task.start_datetime.split(' ')[0] : task.start_date;
  const st = parseTaskDate(stStr);
  if (st && dayCmp(st, now) === 0) return true;
  const due = parseTaskDate(task.estimate_deadline) ?? parseTaskDate(task.end_date);
  if (due && dayCmp(due, now) === 0) return true;
  return false;
}

/** Backwards-compat: true if task is in Today or Overdue bucket. */
export function isTodayOrOverdueBucket(task: Task, now: Date = new Date()): boolean {
  return isTodayBucket(task, now) || isOverdueBucket(task, now);
}

export type SmartBucketKey = 'overdue' | 'today' | 'upcoming' | 'completed';

export function splitSmartBuckets(tasks: Task[], now: Date = new Date()): Record<SmartBucketKey, Task[]> {
  const overdue: Task[] = [];
  const today: Task[] = [];
  const upcoming: Task[] = [];
  const completed: Task[] = [];

  for (const t of tasks) {
    if (t.status === 'Completed') {
      completed.push(t);
      continue;
    }
    if (isOverdueBucket(t, now)) {
      overdue.push(t);
    } else if (isTodayBucket(t, now)) {
      today.push(t);
    } else {
      upcoming.push(t);
    }
  }

  return { overdue, today, upcoming, completed };
}

/** Today focus view: active work + todos that are due / overdue / start today. */
export function filterTodayFocusTasks(tasks: Task[], now: Date = new Date()): Task[] {
  return tasks.filter((t) => {
    if (t.status === 'Completed') return false;
    if (t.status === 'In process' || t.status === 'Stalled') return true;
    if (t.status === 'Todo') return isTodayOrOverdueBucket(t, now);
    return false;
  });
}
