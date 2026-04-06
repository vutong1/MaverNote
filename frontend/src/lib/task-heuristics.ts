import type { Task } from '@/types';
import { parseTaskDate } from './task-buckets';

/**
 * Returns true if a task's deadline is within 7 days.
 */
export function isWithinOneWeek(task: Task, now: Date = new Date()): boolean {
  if (task.status === 'Completed') return false;
  const deadlineStr = task.estimate_deadline || task.end_date;
  if (!deadlineStr) return false;

  const deadline = parseTaskDate(deadlineStr);
  if (!deadline) return false;

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.ceil((deadline.getTime() - today.getTime()) / 86_400_000);
  
  return diffDays <= 7;
}

/**
 * Returns effective priority based on user-set priority AND the "1 week rule".
 */
export function getEffectivePriority(task: Task, now: Date = new Date()): 'Important' | 'Normal' | 'Low' {
  if (isWithinOneWeek(task, now)) return 'Important';
  return task.priority as any;
}

/**
 * Eisenhower Matrix Urgency: within 3 days or 1 week based on user's new request.
 * The user said "task nào còn 1 tuần thì cảnh báo + ưu tiên".
 */
export function isTaskUrgent(task: Task, now: Date = new Date()): boolean {
  return isWithinOneWeek(task, now);
}

/**
 * Eisenhower Matrix Importance.
 */
export function isTaskImportant(task: Task, now: Date = new Date()): boolean {
  return getEffectivePriority(task, now) === 'Important';
}
