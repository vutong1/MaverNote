-- Migration 002: Merge start_date+start_time → start_datetime, end_date+end_time → end_datetime
-- Run once. Uses IF NOT EXISTS so it is safe to re-run.

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_datetime TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS end_datetime   TEXT NOT NULL DEFAULT '';

-- Populate start_datetime from existing start_date + start_time
UPDATE tasks
SET start_datetime = CASE
  WHEN start_date <> '' AND start_time <> '' THEN start_date || ' ' || start_time
  WHEN start_date <> ''                       THEN start_date || ' 00:00'
  ELSE ''
END
WHERE start_datetime = '';

-- Populate end_datetime from existing end_date + end_time
UPDATE tasks
SET end_datetime = CASE
  WHEN end_date <> '' AND end_time <> '' THEN end_date || ' ' || end_time
  WHEN end_date <> ''                    THEN end_date || ' 00:00'
  WHEN start_date <> '' AND end_time <> '' THEN start_date || ' ' || end_time
  ELSE ''
END
WHERE end_datetime = '';

CREATE INDEX IF NOT EXISTS idx_tasks_start_datetime ON tasks(start_datetime);
CREATE INDEX IF NOT EXISTS idx_tasks_end_datetime   ON tasks(end_datetime);
