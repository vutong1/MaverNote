export interface Category {
  id: string;
  name: string;
  type: 'section' | 'folder' | 'project' | 'document';
  parent_id: string | null;
  sort_order: number;
  created_at: string;
}

export type ReminderType = 'absolute' | 'relative' | 'location' | 'nagging';

export interface Reminder {
  id: string;
  type: ReminderType;
  
  // For absolute type (specific date/time)
  date?: string; // ISO date or DD/MM/YYYY
  time?: string; // HH:mm

  // For relative type (before deadline/start)
  offsetMinutes?: number; // positive = before, e.g. 15 = 15 mins before

  // For location type (browser geofence when lat/lng set)
  placeName?: string;
  trigger?: 'arrive' | 'leave';
  lat?: number;
  lng?: number;
  radiusMeters?: number;

  // For nagging type (persistent loop until completed)
  intervalMinutes?: number; // repeats every X minutes

  // For recurring (absolute/relative combos)
  recurrenceRule?: string; // e.g. "every Monday"
  
  // Web Push/Local state
  isSnoozed?: boolean;
  isDismissed?: boolean;
}

export interface Task {
  id: string;
  task_number: number;
  title: string;
  priority: 'Important' | 'Normal' | 'Low';
  status: string;
  time_to_do: string;
  work_for: string;
  /** Comma-separated names of people responsible (e.g. "An, Bình"). */
  assignees: string;
  notes: string;
  estimate_deadline: string;
  end_date: string;
  overdue: string;
  documents: string;
  result: string;
  external_links: string;
  description: string;
  category_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  custom_fields: Record<string, string>;
  
  /** Date task was started (DD/MM/YYYY, auto-set to creation date in Vietnam TZ, user-editable) */
  start_date: string;
  /** Time task was started (HH:mm, auto-set to creation time in Vietnam TZ, user-editable) */
  start_time: string;
  /** Time task ends on a given day (HH:mm, user-defined) */
  end_time: string;

  /** List of reminders configured for this task */
  reminders?: Reminder[];
}

export interface CategoryTree extends Category {
  children: CategoryTree[];
}

/** Sidebar drag-and-drop: nest into folder/section, reorder among siblings, or move to root. */
export type CategoryDropAction =
  | { kind: 'root' }
  | { kind: 'into'; parentId: string }
  | { kind: 'before'; siblingId: string }
  | { kind: 'after'; siblingId: string };

export type ViewMode = 'project' | 'calendar' | 'kanban' | 'today' | 'preview' | 'matrix' | 'deadline';

export type ColumnDataType = 'task' | 'text' | 'time_estimate' | 'date' | 'dropdown';

export interface DropdownOption {
  value: string;
  label: string;
  color: string;
}

export interface ColumnConfig {
  key: string;
  label: string;
  width: number;
  visible: boolean;
  resizable: boolean;
  /** True for user-created custom columns (data stored in task.custom_fields) */
  isCustom?: boolean;
  /** Data type for rendering the correct cell editor */
  dataType?: ColumnDataType;
  /** Options for dropdown-type columns */
  dropdownOptions?: DropdownOption[];
}

export interface FilterConfig {
  field: string;
  operator: 'equals' | 'contains' | 'not_equals';
  value: string;
}

export interface SortConfig {
  field: string;
  direction: 'asc' | 'desc';
}

export interface Doc {
  id: string;
  title: string;
  content: string;
  parent_id: string | null;
  category_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface DocBreadcrumb {
  id: string;
  title: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  approved: number;
  storage_used_bytes: number;
  storage_limit_bytes: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminStats {
  totalUsers: number;
  approvedUsers: number;
  pendingUsers: number;
  adminCount: number;
  totalTasks: number;
  totalDocs: number;
  totalCategories: number;
  totalShares: number;
  totalStorageUsed: number;
  recentLogins: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    last_login_at: string;
  }>;
}
