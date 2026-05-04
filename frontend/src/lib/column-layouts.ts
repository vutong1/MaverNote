import { ColumnConfig } from '@/types';
import { api } from './api';

const STORAGE_KEY = 'mavernote-column-layouts-v1';
const SETTINGS_KEY = 'task_table_columns';

export const NATIVE_TASK_FIELDS: ColumnConfig[] = [
  { key: 'task_number', label: '# No', width: 40, visible: true, resizable: false },
  { key: 'title', label: 'Tasks', width: 280, visible: true, resizable: true },
  { key: 'priority', label: 'Priority', width: 120, visible: true, resizable: true },
  { key: 'status', label: 'Status', width: 120, visible: true, resizable: true },
  { key: 'time_to_do', label: 'Time to do', width: 100, visible: true, resizable: true },
  { key: 'start_datetime', label: 'Start Time', width: 155, visible: true, resizable: true },
  { key: 'end_datetime', label: 'End Time', width: 155, visible: true, resizable: true },
  { key: 'work_for', label: 'Work for', width: 150, visible: true, resizable: true },
  { key: 'assignees', label: 'Assignees', width: 160, visible: true, resizable: true },
  { key: 'notes', label: 'Notes', width: 140, visible: true, resizable: true },
  { key: 'overdue', label: 'Overdue', width: 90, visible: true, resizable: true },
  { key: 'documents', label: 'Documents', width: 120, visible: true, resizable: true },
  { key: 'result', label: 'Result', width: 120, visible: true, resizable: true },
  { key: 'external_links', label: 'External Links', width: 130, visible: true, resizable: true },
  { key: 'created_at', label: 'Created', width: 140, visible: false, resizable: true },
  { key: 'updated_at', label: 'Updated', width: 140, visible: false, resizable: true },
];

/**
 * Migrate legacy column keys that were replaced:
 *   start_date  → start_datetime
 *   start_time  → (removed, folded into start_datetime)
 *   end_time    → end_datetime
 * This guards against stale localStorage/DB layouts that still carry old keys.
 */
const LEGACY_KEY_MAP: Record<string, string | null> = {
  start_date: 'start_datetime',
  start_time: null,        // merged into start_datetime — drop
  end_time: 'end_datetime',
  estimate_deadline: null, // dropped
  end_date: null,          // dropped
};

export function migrateColumns(cols: ColumnConfig[]): ColumnConfig[] {
  const seen = new Set<string>();
  const result: ColumnConfig[] = [];
  for (const col of cols) {
    const mapped = Object.prototype.hasOwnProperty.call(LEGACY_KEY_MAP, col.key)
      ? LEGACY_KEY_MAP[col.key]
      : col.key;
    if (mapped === null) continue; // drop removed keys
    if (seen.has(mapped)) continue; // dedup (e.g. if both start_date and start_datetime existed)
    seen.add(mapped);
    
    const finalCol = mapped !== col.key ? { ...col, key: mapped } : { ...col };
    
    // Forcefully update labels from NATIVE_TASK_FIELDS so users see the renamed columns
    const nativeEquivalent = NATIVE_TASK_FIELDS.find(n => n.key === mapped);
    if (nativeEquivalent) {
      finalCol.label = nativeEquivalent.label;
    }

    result.push(finalCol);
  }
  // Ensure start_datetime and end_datetime are present (auto-added if missing from old layouts)
  for (const native of NATIVE_TASK_FIELDS) {
    if ((native.key === 'start_datetime' || native.key === 'end_datetime') && !seen.has(native.key)) {
      result.push({ ...native });
    }
  }
  // created_at / updated_at are opt-in — do not auto-inject them
  return result;
}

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

// In-memory cache to prevent read-modify-write races on rapid column saves
let _cachedLayouts: LayoutMap | null = null;

export async function loadLayoutsFromApi(workspaceId: string): Promise<LayoutMap> {
  try {
    const value = await api.workspaces.getSetting(workspaceId, SETTINGS_KEY);
    if (value && typeof value === 'object') {
      // Also update localStorage as cache
      saveLayouts(value as LayoutMap);
      _cachedLayouts = value as LayoutMap;
      return _cachedLayouts;
    }
  } catch {
    // Fall back to localStorage
  }
  const local = loadLayouts();
  _cachedLayouts = local;
  return local;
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
  const cols = layouts[scope] ?? [...NATIVE_TASK_FIELDS];
  return migrateColumns(cols);
}

export async function setLayoutForScopeApi(workspaceId: string, scope: string, columns: ColumnConfig[]): Promise<void> {
  // Use cached layouts to avoid read-modify-write race on rapid saves
  const layouts: LayoutMap = _cachedLayouts ? { ..._cachedLayouts } : loadLayouts();
  layouts[scope] = columns;
  _cachedLayouts = layouts;
  // Save to both API and localStorage
  await saveLayoutsToApi(workspaceId, layouts);
  saveLayouts(layouts);
}

/**
 * Re-order `cols` so that native keys appear in NATIVE_TASK_FIELDS
 * canonical order (preserving saved width/visible), then append any
 * custom (non-native) columns at the end.
 * This keeps Master Hub column order in sync with project views.
 */
export function normalizeToNativeOrder(cols: ColumnConfig[]): ColumnConfig[] {
  const byKey = new Map(cols.map((c) => [c.key, c]));
  const result: ColumnConfig[] = [];
  for (const native of NATIVE_TASK_FIELDS) {
    const saved = byKey.get(native.key);
    result.push(saved ? { ...saved } : { ...native });
    byKey.delete(native.key);
  }
  // Append custom columns that aren't in NATIVE_TASK_FIELDS
  for (const col of byKey.values()) {
    result.push(col);
  }
  return result;
}

/**
 * Build the "Master Hub" column list.
 * NATIVE_TASK_FIELDS is always the base so the column order stays
 * identical to the project view. Any custom columns found in saved
 * project layouts are appended after the native fields.
 */
export function buildAllTasksColumns(): ColumnConfig[] {
  const layouts = loadLayouts();
  const allScopes = Object.values(layouts);

  // Native fields define the canonical order — never let a per-project
  // layout override this (that was the source of ordering mismatches).
  const seen = new Set(NATIVE_TASK_FIELDS.map((c) => c.key));
  const merged = [...NATIVE_TASK_FIELDS];

  // Append custom (non-native) columns from every saved scope.
  for (const list of allScopes.map(migrateColumns)) {
    for (const col of list) {
      if (!seen.has(col.key)) {
        seen.add(col.key);
        merged.push(col);
      }
    }
  }

  return merged;
}
