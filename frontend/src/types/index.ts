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
  /** Comma-separated names of people responsible (e.g. "Alice, Bob"). */
  assignees: string;
  /** IDs of users assigned to this task */
  assigned_user_ids?: string[];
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
  
  /** Combined start datetime "DD/MM/YYYY HH:mm" (auto-set on creation from Vietnam TZ, user-editable) */
  start_datetime: string;
  /** Combined end datetime "DD/MM/YYYY HH:mm" (user-defined) */
  end_datetime: string;
  /** Date task was started (DD/MM/YYYY, derived from start_datetime for backward compat) */
  start_date: string;
  /** Time task was started (HH:mm, derived from start_datetime for backward compat) */
  start_time: string;
  /** Time task ends on a given day (HH:mm, derived from end_datetime for backward compat) */
  end_time: string;

  /** List of reminders configured for this task */
  reminders?: Reminder[];

  /** Parent task ID for subtasks */
  parent_task_id?: string | null;

  /** Recurrence rule JSON string (empty if not recurring) */
  recurrence?: string;

  /** Tags attached to this task (populated on demand) */
  tags?: Tag[];

  /** Sprint this task is assigned to */
  sprint_id?: string | null;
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

export type ViewMode = 'project' | 'calendar' | 'kanban' | 'today' | 'preview' | 'matrix' | 'deadline' | 'gantt' | 'completed';

export type ColumnDataType =
  | 'task'
  | 'text'
  | 'time_estimate'
  | 'date'
  | 'time'
  | 'dropdown'
  | 'number'
  | 'checkbox'
  | 'url'
  | 'email'
  | 'phone'
  | 'rating'
  | 'multi_select'
  | 'progress'
  | 'color_label'
  | 'currency'
  | 'created_at'
  | 'updated_at';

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
  /** Options for multi_select columns */
  multiSelectOptions?: DropdownOption[];
  /** Number format: plain number, currency, or percent */
  numberFormat?: 'number' | 'currency_vnd' | 'currency_usd' | 'percent';
  /** Maximum rating stars (default 5) */
  ratingMax?: number;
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
  workspace_id?: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  linked_at?: string;
}

export interface TaskDocLink extends Doc {
  linked_at: string;
}

export interface DocBreadcrumb {
  id: string;
  title: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  slug: string;
  role: 'admin' | 'user';
  approved: number;
  storage_used_bytes: number;
  storage_limit_bytes: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  totp_enabled?: 0 | 1;
}

/** Admin-only support view of a single user's workspaces, projects and tasks. */
export interface AdminUserActivity {
  user: { id: string; email: string; name: string };
  workspaces: Array<{
    id: string; name: string; slug: string | null; role: string; is_owner: boolean;
  }>;
  projects: Array<{
    id: string; name: string; workspace_id: string;
    task_count: number; completed_count: number;
  }>;
  tasks: Array<{
    id: string; task_number: number; title: string; status: string; priority: string;
    workspace_id: string; estimate_deadline: string; end_date: string; end_time: string;
    updated_at: string; is_creator: boolean; reminder_count: number;
  }>;
  taskCounts: { total: number; completed: number; open: number };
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
  /** Sum of per-user storage_limit_bytes; must stay ≤ poolCapBytes. */
  poolCapBytes?: number;
  poolAllocatedBytes?: number;
  poolUsedBytes?: number;
  diskTotalBytes?: number | null;
  diskFreeBytes?: number | null;
  diskPath?: string | null;
  capSource?: 'env' | 'disk' | 'fallback';
  poolFraction?: number | null;
  recentLogins: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    last_login_at: string;
  }>;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  /** URL segment: workspace creator's user slug (matches /workspace/[owner_slug]/[slug]) */
  owner_slug: string;
  description: string;
  color: string;
  icon: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  /** Current user's role in this workspace (returned by GET /api/workspaces) */
  role?: 'owner' | 'admin' | 'member';
  member_count?: number;
}

export interface WorkspaceMember {
  workspace_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  joined_at: string;
  name?: string;
  email?: string;
}

export interface CategoryMember {
  category_id: string;
  user_id: string;
  role: 'admin' | 'member' | 'viewer';
  joined_at: string;
  name?: string;
  email?: string;
}

export interface AssignableUser {
  id: string;
  name: string;
  email: string;
  source?: 'workspace' | 'project';
}

export interface DocMember {
  doc_id: string;
  user_id: string;
  role: 'editor' | 'viewer';
  joined_at: string;
  name?: string;
  email?: string;
}

// ── New feature types ──────────────────────────────────────────────────────

export interface TaskComment {
  id: string;
  task_id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  content: string;
  content_html?: string;
  parent_comment_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocComment {
  id: string;
  doc_id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  content: string;
  content_html?: string;
  parent_comment_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  workspace_id: string;
  created_at: string;
}

export interface TimeEntry {
  id: string;
  task_id: string;
  user_id: string;
  user_name?: string;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number | null;
  note: string;
  workspace_id: string;
  created_at: string;
}

export interface ActivityEntry {
  id: string;
  workspace_id: string;
  user_id: string;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  entity_title: string;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface RecurrenceRule {
  frequency: 'daily' | 'weekly' | 'monthly' | 'weekdays';
  day?: string;        // for weekly: e.g. "monday"
  dayOfMonth?: number; // for monthly
}

export interface UserProfileSettings {
  timezone: string;
  email_notify: string;
}

// ── Quick-win feature types ────────────────────────────────────────────────

export interface TaskDependency {
  id: string;
  task_id: string;
  depends_on_id: string;
  dependency_id?: string; // alias in GET response
  dependent_id?: string;
  type: 'blocks' | 'relates_to';
  workspace_id: string;
  title?: string;
  status?: string;
  priority?: string;
  task_number?: number;
}

export interface TaskDependencies {
  blocked_by: TaskDependency[];
  blocks: TaskDependency[];
}

export interface SavedView {
  id: string;
  workspace_id: string;
  user_id: string;
  owner_name?: string;
  name: string;
  description?: string;
  config: Record<string, unknown>;
  is_shared: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface PaginatedTasks {
  tasks: Task[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export interface ServerDashboardMetrics {
  executive: {
    totalTasks: number;
    activeTasks: number;
    overdueCount: number;
    completedCount: number;
    completionPct: number;
    importantOpen: number;
    projectsAtRisk: number;
    topProjectByTasks: { name: string; count: number } | null;
  };
  statusBreakdown: Array<{ status: string; count: number; pct: number }>;
  stallRatePct: number;
  byProject: Array<{
    name: string;
    total: number;
    active: number;
    completed: number;
    overdue: number;
    overdueRatePct: number;
  }>;
  treemapData: Array<{ name: string; size: number }>;
  dueBuckets: Array<{ label: string; count: number }>;
  dueBucketsNote: string;
  onTimeProxyPct: number | null;
  avgDelayDaysCompleted: number | null;
  priorityByStatus: Array<{ priority: string; status: string; count: number }>;
  projectByStatusHeatmap: Array<{ project: string; status: string; count: number }>;
  priorityByStatusHeatmap: Array<{ priority: string; status: string; count: number }>;
  topIssues: Array<{ id: string; title: string; detail: string; severity: string }>;
  weeklyActivity: Array<{ weekStart: string; weekLabel: string; created: number; completed: number }>;
  burndownHeuristic: Array<{ label: string; remainingOpen: number }>;
  forecast: {
    openTasks: number;
    avgCompletedPerWeek: number;
    weeksToClearOpen: number | null;
    note: string;
  };
  riskAlerts: string[];
  byAssignee: Array<{ name: string; total: number; active: number; overdue: number }>;
}

export interface TotpSetupResponse {
  secret: string;
  otpauth_url: string;
  qr_code: string;
}

export interface Sprint {
  id: string;
  workspace_id: string;
  name: string;
  goal: string;
  start_date: string | null;
  end_date: string | null;
  status: 'planning' | 'active' | 'completed';
  created_at: string;
  updated_at: string;
  /** Attached by the list endpoint */
  task_count?: number;
  completed_count?: number;
}

export type FocusGoalType = 'short' | 'long';
export type FocusPriority = 'high' | 'normal' | 'low';

export interface FocusPlan {
  id: string;
  user_id: string;
  name: string;
  color: string;
  icon: string;
  planning_answers: Record<string, string>;
  sort_order: number;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

export interface FocusGoal {
  id: string;
  plan_id: string;
  user_id: string;
  title: string;
  description: string;
  goal_type: FocusGoalType;
  status: 'active' | 'completed' | 'archived';
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FocusDailyTask {
  id: string;
  plan_id: string;
  goal_id: string | null;
  user_id: string;
  task_date: string;
  title: string;
  notes: string;
  priority: FocusPriority;
  is_completed: number;
  source: 'manual' | 'ai';
  rolled_from_task_id: string | null;
  rolled_over_to: string | null;
  xp_awarded_at: string | null;
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FocusStats {
  user_id: string;
  total_xp: number;
  level: number;
  streak_count: number;
  last_active_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface FocusTaskDraft {
  title: string;
  notes: string;
  priority: FocusPriority;
}

// ── WebSocket & Real-time Collaboration Types ──────────────────────────────

export interface WsAuthOk {
  type: 'auth-ok';
  user_id: string;
  email: string;
}

export interface WsEntityChange {
  type: 'entity-change';
  workspace_id: string;
  entity_type: 'task' | 'doc' | 'category' | 'comment' | 'sprint' | 'tag' | 'time_visual_schedule';
  action: 'create' | 'update' | 'delete' | 'reorder';
  entity_id: string;
  data?: Record<string, unknown>;
}

export interface WsDocSync {
  type: 'doc-sync';
  doc_id: string;
  state: string; // base64
}

export interface WsDocUpdate {
  type: 'doc-update';
  doc_id: string;
  update: string; // base64
  user_id?: string;
}

export interface WsPresence {
  type: 'presence';
  doc_id: string;
  users: Array<{ user_id: string; email: string; name: string }>;
}

export interface WsAwarenessUpdate {
  type: 'awareness-update';
  doc_id: string;
  update: string; // base64
  user_id?: string;
}

export interface WsCursorUpdate {
  type: 'cursor-update';
  doc_id: string;
  user_id?: string;
  cursor: Record<string, unknown>;
}

export type WsServerMessage =
  | WsAuthOk
  | { type: 'auth-error'; message: string }
  | WsEntityChange
  | WsDocSync
  | WsDocUpdate
  | WsPresence
  | WsAwarenessUpdate
  | WsCursorUpdate
  | { type: 'error'; message: string };

export interface Note {
  id: string;
  title: string;
  content: string;
  icon: string;
  cover_url: string;
  parent_id: string | null;
  workspace_id: string;
  created_by: string;
  sort_order: number;
  is_favorite: number;
  is_archived: number;
  type: 'page' | 'section';
  created_at: string;
  updated_at: string;
}

export interface NoteComment {
  id: string;
  note_id: string;
  parent_comment_id: string | null;
  workspace_id: string;
  user_id: string;
  user_name: string;
  content: string;
  is_edited: number;
  created_at: string;
  updated_at: string;
}

export interface NoteShare {
  id: string;
  note_id: string;
  workspace_id: string;
  token: string;
  is_public: number;
  can_edit: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// ── Study Feature Types ──────────────────────────────────────────────────────

export interface StudySubject {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  color: string;
  status: 'active' | 'completed' | 'paused' | 'archived';
  progressPercent: number;
  targetDate: string | null;
  totalStudyMinutes: number;
  notes: string | null;
  sortOrder: number;
  nodes?: StudyRoadmapNode[];
  createdAt: string;
  updatedAt: string;
}

export interface StudyResource {
  type: 'url' | 'book' | 'video' | 'article';
  title: string;
  url?: string;
}

export interface StudyRoadmapNode {
  id: string;
  subjectId: string;
  title: string;
  description: string | null;
  status: 'not_started' | 'in_progress' | 'completed' | 'skipped';
  sortOrder: number;
  estimatedHours: number | null;
  completedAt: string | null;
  resources: StudyResource[];
  createdAt: string;
  updatedAt: string;
}

export interface StudySession {
  id: string;
  subjectId: string | null;
  subjectName?: string;
  durationMinutes: number;
  notes: string | null;
  sessionDate: string;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface QuizOption {
  text: string;
  isCorrect: boolean;
}

export interface QuizQuestion {
  id: string;
  quizSetId: string;
  question: string;
  options: QuizOption[];
  explanation: string | null;
  difficulty: 'easy' | 'medium' | 'hard';
  sortOrder: number;
  createdAt: string;
}

export interface QuizSet {
  id: string;
  subjectId: string | null;
  title: string;
  description: string | null;
  sourceType: 'manual' | 'ai_text' | 'ai_file';
  questionCount: number;
  bestScorePct: number | null;
  lastAttemptAt: string | null;
  questions?: QuizQuestion[];
  createdAt: string;
  updatedAt: string;
}

export interface QuizAttempt {
  id: string;
  quizSetId: string;
  score: number;
  total: number;
  scorePct: number;
  timeSeconds: number;
  completedAt: string;
}

export interface Flashcard {
  id: string;
  deckId: string;
  front: string;
  back: string;
  hint: string | null;
  tags: string[];
  difficulty: 'easy' | 'medium' | 'hard';
  intervalDays: number;
  easinessFactor: number;
  repetitions: number;
  nextReviewAt: string;
  lastReviewedAt: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardDeck {
  id: string;
  subjectId: string | null;
  title: string;
  description: string | null;
  sourceType: 'manual' | 'ai_text' | 'ai_file';
  cardCount: number;
  dueCount?: number;
  cards?: Flashcard[];
  createdAt: string;
  updatedAt: string;
}

export interface StudyResearchMessage {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface StudyResearchSession {
  id: string;
  subjectId: string | null;
  title: string;
  messages: StudyResearchMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface StudyStats {
  subjects: number;
  totalSessions: number;
  totalMinutes: number;
  quizSets: number;
  flashcards: number;
  dueFlashcards: number;
  currentStreak: number;
  recentActivity: Array<{ session_date: string; minutes: number }>;
}
