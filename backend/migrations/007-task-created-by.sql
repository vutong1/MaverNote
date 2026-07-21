-- Task creator attribution + deadline notification fallback
-- Run this after deploying the code changes.
--
-- The app also applies step 1 automatically at boot (database.js), so running
-- this file is optional — it exists for operators who prefer explicit migrations
-- and for the verification queries below.

-- ============================================================================
-- 1. ADD created_by TO tasks
-- ============================================================================
-- Idempotent: no-op when the column already exists.
-- Notification recipients = assignees + creator; without this column a task with
-- no assignee has nobody to notify.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS created_by TEXT NOT NULL DEFAULT '';

-- Speeds up the deadline job's creator lookups on large task tables.
CREATE INDEX IF NOT EXISTS idx_tasks_created_by
  ON tasks (created_by) WHERE created_by <> '';

-- ============================================================================
-- 2. VERIFICATION (read-only — run and inspect)
-- ============================================================================

-- 2a. Column exists with the expected type and default?
--   expected: text | NO | ''::text
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'tasks' AND column_name = 'created_by';

-- 2b. Attribution coverage. Tasks created before this migration keep created_by = ''
--   (the data was never recorded, so it cannot be backfilled).
SELECT
  COUNT(*)                                 AS total_tasks,
  COUNT(*) FILTER (WHERE created_by <> '') AS with_creator,
  COUNT(*) FILTER (WHERE created_by =  '') AS legacy_blank
FROM tasks;

-- 2c. Any created_by pointing at a non-existent user? Expected: 0 rows.
SELECT t.created_by, COUNT(*) AS n
FROM tasks t
LEFT JOIN users u ON u.id = t.created_by
WHERE t.created_by <> '' AND u.id IS NULL
GROUP BY t.created_by;

-- 2d. Tasks that will NOW receive deadline emails but previously received none
--   (no assignee, but a creator is recorded).
SELECT COUNT(*) AS newly_notifiable
FROM tasks
WHERE status <> 'Completed'
  AND created_by <> ''
  AND (assigned_user_ids IS NULL OR assigned_user_ids = '[]'::jsonb);

-- ============================================================================
-- 3. REPAIR: orphaned subtasks from the ai-agent bulk-subtask bug
-- ============================================================================
-- Before the fix, the bulk-subtask INSERT had misaligned placeholders, writing
-- the literal '[]' into workspace_id (and start_date into custom_fields, etc.).
-- Such rows belong to no workspace, so they are invisible in the UI and can
-- never be notified.

-- 3a. How many are affected? Inspect before deleting anything.
SELECT COUNT(*) AS orphaned_subtasks FROM tasks WHERE workspace_id = '[]';

-- 3b. Inspect them, including the parent they were meant to hang off.
SELECT t.id, t.title, t.parent_task_id, p.workspace_id AS parent_workspace_id
FROM tasks t
LEFT JOIN tasks p ON p.id = t.parent_task_id
WHERE t.workspace_id = '[]'
ORDER BY t.task_number
LIMIT 100;

-- 3c. OPTIONAL REPAIR — re-home orphans to their parent's workspace.
--     Review 3b output first. Uncomment to apply.
-- UPDATE tasks t
--    SET workspace_id = p.workspace_id
--   FROM tasks p
--  WHERE t.parent_task_id = p.id
--    AND t.workspace_id = '[]'
--    AND p.workspace_id <> '[]'
--    AND p.workspace_id <> '';

-- 3d. Orphans with no recoverable parent workspace remain after 3c.
--     Decide explicitly whether to delete them; this is destructive.
-- SELECT id, title FROM tasks WHERE workspace_id = '[]';
