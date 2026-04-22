import { ColumnConfig } from '@/types';
import { api } from './api';

const STORAGE_KEY = 'mavernote-column-layouts-v1';
const SETTINGS_KEY = 'task_table_columns';

export const NATIVE_TASK_FIELDS: ColumnConfig[] = [
  { key: 'task_number', label: '#', width: 40, visible: true, resizable: false },
  { key: 'title', label: 'Task', width: 280, visible: true, resizable: true },
  { key: 'priority', label: 'Priority', width: 120, visible: true, resizable: true },
  { key: 'status', label: 'Status', width: 120, visible: true, resizable: true },
  { key: 'time_to_do', label: 'Time to do', width: 100, visible: true, resizable: true },
  { key: 'work_for', label: 'Work for', width: 150, visible: true, resizable: true },
  { key: 'assignees', label: 'Assignees', width: 160, visible: true, resizable: true },
  { key: 'notes', label: 'Notes', width: 140, visible: true, resizable: true },
  { key: 'start_datetime', label: 'Start', width: 155, visible: true, resizable: true },
  { key: 'end_datetime', label: 'End', width: 155, visible: true, resizable: true },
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

// ═════════════════════════════════════════════════════════════════════════════
// Database-synced column layout functions
// ═════════════════════════════════════════════════════════════════════════════

export async function loadLayoutsFromApi(workspaceId: string): Promise<LayoutMap> {
  try {
    const value = await api.workspaces.getSetting(workspaceId, SETTINGS_KEY);
    if (value && typeof value === 'object') {
      // Also update localStorage as cache
      saveLayouts(value as LayoutMap);
      return value as LayoutMap;
    }
  } catch {
    // Fall back to localStorage
  }
  return loadLayouts();
}

export async function saveLayoutsToApi(workspaceId: string, layouts: LayoutMap): Promise<void> {
  try {
    await api.workspaces.setSetting(workspaceId, SETTINGS_KEY, layouts);
  } catch {
    // Ignore API errors - localStorage is the fallback
  }
}

export async function getLayoutForScopeApi(workspaceId: string, scope: string): Promise<ColumnConfig[]> {
  const layouts = await loadLayoutsFromApi(workspaceId);
  return layouts[scope] ?? [...NATIVE_TASK_FIELDS];
}

export async function setLayoutForScopeApi(workspaceId: string, scope: string, columns: ColumnConfig[]): Promise<void> {
  const layouts = await loadLayoutsFromApi(workspaceId);
  layouts[scope] = columns;
  // Save to both API and localStorage
  await saveLayoutsToApi(workspaceId, layouts);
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
