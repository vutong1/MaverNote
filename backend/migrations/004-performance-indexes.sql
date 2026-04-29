-- Performance Indexes Migration
-- Adds covering indexes for the most common query patterns identified in the audit.
-- Uses CONCURRENTLY so existing traffic is not blocked during index builds.
-- Safe to re-run — all statements use IF NOT EXISTS.

-- ==============================================================================
-- tasks table — primary hot path for almost every API endpoint
-- ==============================================================================

-- Most queries filter by workspace_id first
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_workspace_id
  ON tasks (workspace_id);

-- Kanban / project views filter by category_id
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_category_id
  ON tasks (category_id);

-- Subtask expansion and cloneTaskSubtree
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_parent_task_id
  ON tasks (parent_task_id) WHERE parent_task_id IS NOT NULL;

-- Status filter (Kanban column grouping, stats)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_status
  ON tasks (status);

-- Default sort order for task list (sort_order + task_number composite)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_workspace_sort
  ON tasks (workspace_id, sort_order, task_number);

-- work_for lookup used by project-type categories
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_work_for
  ON tasks (work_for, workspace_id) WHERE work_for IS NOT NULL;

-- AI agent PRIORITY_SORT: incomplete + overdue tasks first
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_ai_priority
  ON tasks (workspace_id, status, estimate_deadline, sort_order, task_number);

-- ==============================================================================
-- docs table
-- ==============================================================================

-- Tree endpoint: root-level docs per workspace
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_docs_workspace_parent
  ON docs (workspace_id, parent_id);

-- Category sidebar nav
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_docs_category_id
  ON docs (category_id) WHERE category_id IS NOT NULL;

-- Default listing sort
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_docs_workspace_sort
  ON docs (workspace_id, sort_order, created_at);

-- ==============================================================================
-- categories table
-- ==============================================================================

-- Workspace sidebar and parent hierarchy traversal
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_categories_workspace_parent
  ON categories (workspace_id, parent_id);

-- Recursive CTE anchor: workspace root categories
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_categories_workspace_type
  ON categories (workspace_id, type);

-- ==============================================================================
-- comments (task + doc + note)
-- ==============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_comments_task_id
  ON task_comments (task_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_comments_workspace_id
  ON task_comments (workspace_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_doc_comments_doc_id
  ON doc_comments (doc_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_note_comments_note_id
  ON note_comments (note_id);

-- ==============================================================================
-- workspace_members — join hot path for access control checks
-- ==============================================================================

-- requireAuth checks workspace_members (workspace_id, user_id) on every request
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspace_members_user_workspace
  ON workspace_members (user_id, workspace_id);

-- ==============================================================================
-- task_sync_pairs — used in mirror/clone operations
-- ==============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_sync_pairs_left
  ON task_sync_pairs (left_task_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_sync_pairs_right
  ON task_sync_pairs (right_task_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_sync_pairs_sync_id
  ON task_sync_pairs (sync_id);

-- ==============================================================================
-- notes — notes page listing
-- ==============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notes_workspace_sort
  ON notes (workspace_id, sort_order, created_at);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notes_workspace_archived
  ON notes (workspace_id, is_archived);

-- ==============================================================================
-- tags — tag filter in task lists
-- ==============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_tags_task_id
  ON task_tags (task_id) WHERE task_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_tags_workspace_id
  ON task_tags (workspace_id) WHERE workspace_id IS NOT NULL;
