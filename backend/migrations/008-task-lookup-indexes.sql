-- Task lookup indexes for the admin per-user activity view
-- Run this after deploying the code changes.
--
-- The app also applies these automatically at boot (database.js INDEXES_SQL),
-- so running this file is optional — it exists for operators who prefer explicit
-- migrations and for the verification queries below.

-- ============================================================================
-- 1. INDEXES
-- ============================================================================

-- Supports "assigned_user_ids @> to_jsonb(<user>)" containment lookups.
-- jsonb_path_ops is smaller and faster than the default jsonb_ops for @> ,
-- which is the only operator we use against this column.
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_gin
  ON tasks USING GIN (assigned_user_ids jsonb_path_ops);

-- Partial: only rows with attribution are ever looked up by creator, so the
-- index stays small on databases full of pre-migration-007 tasks.
CREATE INDEX IF NOT EXISTS idx_tasks_created_by
  ON tasks (created_by) WHERE created_by <> '';

-- ============================================================================
-- 2. VERIFICATION (read-only)
-- ============================================================================

-- 2a. Both indexes present?
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'tasks'
  AND indexname IN ('idx_tasks_assigned_gin', 'idx_tasks_created_by')
ORDER BY indexname;

-- 2b. Index sizes (sanity check they are not unexpectedly huge).
SELECT relname AS index_name, pg_size_pretty(pg_relation_size(oid)) AS size
FROM pg_class
WHERE relname IN ('idx_tasks_assigned_gin', 'idx_tasks_created_by');

-- 2c. Confirm the planner actually uses the GIN index for a containment probe.
--     Expect "Bitmap Index Scan on idx_tasks_assigned_gin".
--     On a very small table Postgres may still choose a seq scan — that is
--     correct behaviour, not a broken index.
-- Mirrors the exact shape used in auth.js and telegram-connector.js:
--   assigned_user_ids @> to_jsonb($1::text)
EXPLAIN (COSTS OFF)
SELECT id FROM tasks
WHERE assigned_user_ids @> to_jsonb('00000000-0000-0000-0000-000000000000'::text);

-- 2d. Confirm the partial index is used for creator lookups.
EXPLAIN (COSTS OFF)
SELECT id FROM tasks WHERE created_by = '00000000-0000-0000-0000-000000000000';
