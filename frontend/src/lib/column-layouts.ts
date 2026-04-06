import { ColumnConfig } from '@/types';

const STORAGE_KEY = 'mavernote-column-layouts-v1';

export const NATIVE_TASK_FIELDS: ColumnConfig[] = [
  { key: 'task_number', label: '#', width: 40, visible: true, resizable: false },
  { key: 'title', label: 'Task', width: 280, visible: true, resizable: true },
  { key: 'priority', label: 'Priority', width: 120, visible: true, resizable: true },
  { key: 'status', label: 'Status', width: 120, visible: true, resizable: true },
  { key: 'time_to_do', label: 'Time to do', width: 100, visible: true, resizable: true },
  { key: 'work_for', label: 'Work for', width: 150, visible: true, resizable: true },
  { key: 'assignees', label: 'Assignees', width: 160, visible: true, resizable: true },
  { key: 'notes', label: 'Notes', width: 140, visible: true, resizable: true },
  { key: 'start_date', label: 'Start Date', width: 130, visible: true, resizable: true },
  { key: 'start_time', label: 'Start Time', width: 110, visible: true, resizable: true },
  { key: 'end_time', label: 'End Time', width: 110, visible: true, resizable: true },
  { key: 'estimate_deadline', label: 'Estimate Deadline', width: 140, visible: true, resizable: true },
  { key: 'reminders', label: 'Reminders', width: 140, visible: true, resizable: true },
  { key: 'end_date', label: 'End Date', width: 120, visible: true, resizable: true },
  { key: 'overdue', label: 'Overdue', width: 90, visible: true, resizable: true },
  { key: 'documents', label: 'Documents', width: 120, visible: true, resizable: true },
  { key: 'result', label: 'Result', width: 120, visible: true, resizable: true },
  { key: 'external_links', label: 'External Links', width: 130, visible: true, resizable: true },
];

export type LayoutMap = Record<string, ColumnConfig[]>;

export function scopeKey(selectedCategory: string | null, categoryType?: string): string {
  if (!selectedCategory) return 'all';
  return `${categoryType ?? 'project'}:${selectedCategory}`;
}

export function loadLayouts(): LayoutMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as LayoutMap;
  } catch {
    return {};
  }
}

export function saveLayouts(layouts: LayoutMap) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts));
  } catch { /* quota exceeded – ignore */ }
}

export function getLayoutForScope(scope: string): ColumnConfig[] {
  const layouts = loadLayouts();
  return layouts[scope] ?? [...NATIVE_TASK_FIELDS];
}

export function setLayoutForScope(scope: string, columns: ColumnConfig[]) {
  const layouts = loadLayouts();
  layouts[scope] = columns;
  saveLayouts(layouts);
}

/**
 * Build the "Master Hub" column list by unioning every saved scope layout.
 * Uses the layout with the most columns as the base order, then appends
 * any extra keys from other scopes. Custom column keys missing in a
 * particular task just render as empty cells.
 */
export function buildAllTasksColumns(): ColumnConfig[] {
  const layouts = loadLayouts();
  const allScopes = Object.values(layouts);

  if (allScopes.length === 0) return [...NATIVE_TASK_FIELDS];

  const allLists = [NATIVE_TASK_FIELDS, ...allScopes];
  let baseCols = NATIVE_TASK_FIELDS;
  for (const list of allLists) {
    if (list.length > baseCols.length) baseCols = list;
  }

  const seen = new Set(baseCols.map((c) => c.key));
  const merged = [...baseCols];

  for (const list of allLists) {
    for (const col of list) {
      if (!seen.has(col.key)) {
        seen.add(col.key);
        merged.push(col);
      }
    }
  }

  return merged;
}
