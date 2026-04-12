-- Security Hardening Migration
-- Run this after deploying the code fixes

-- ============================================================================
-- 1. ADD MISSING FOREIGN KEY CONSTRAINTS
-- ============================================================================

-- workspace_members foreign keys
ALTER TABLE workspace_members 
  DROP CONSTRAINT IF EXISTS fk_workspace_members_workspace,
  ADD CONSTRAINT fk_workspace_members_workspace 
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE workspace_members 
  DROP CONSTRAINT IF EXISTS fk_workspace_members_user,
  ADD CONSTRAINT fk_workspace_members_user 
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- workspaces.created_by
ALTER TABLE workspaces 
  DROP CONSTRAINT IF EXISTS fk_workspaces_created_by,
  ADD CONSTRAINT fk_workspaces_created_by 
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE;

-- task_comments.user_id
ALTER TABLE task_comments 
  DROP CONSTRAINT IF EXISTS fk_task_comments_user,
  ADD CONSTRAINT fk_task_comments_user 
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

-- doc_comments.user_id
ALTER TABLE doc_comments 
  DROP CONSTRAINT IF EXISTS fk_doc_comments_user,
  ADD CONSTRAINT fk_doc_comments_user 
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

-- time_entries.user_id
ALTER TABLE time_entries 
  DROP CONSTRAINT IF EXISTS fk_time_entries_user,
  ADD CONSTRAINT fk_time_entries_user 
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- saved_views.user_id
ALTER TABLE saved_views 
  DROP CONSTRAINT IF EXISTS fk_saved_views_user,
  ADD CONSTRAINT fk_saved_views_user 
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- tasks.sprint_id
ALTER TABLE tasks 
  DROP CONSTRAINT IF EXISTS fk_tasks_sprint,
  ADD CONSTRAINT fk_tasks_sprint 
    FOREIGN KEY (sprint_id) REFERENCES sprints(id) ON DELETE SET NULL;

-- reminder_delivery_log.task_id
ALTER TABLE reminder_delivery_log 
  DROP CONSTRAINT IF EXISTS fk_reminder_delivery_log_task,
  ADD CONSTRAINT fk_reminder_delivery_log_task 
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;

-- ============================================================================
-- 2. ADD MISSING INDEXES FOR PERFORMANCE
-- ============================================================================

-- Comment user joins
CREATE INDEX IF NOT EXISTS idx_task_comments_user ON task_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_doc_comments_user ON doc_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_dc_parent ON doc_comments(parent_comment_id);

-- Comment sorting
CREATE INDEX IF NOT EXISTS idx_task_comments_ws_created ON task_comments(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_doc_comments_ws_created ON doc_comments(workspace_id, created_at);

-- Saved views filtering
CREATE INDEX IF NOT EXISTS idx_saved_views_ws_shared_user ON saved_views(workspace_id, is_shared, user_id);

-- Sprint status
CREATE INDEX IF NOT EXISTS idx_sprints_status ON sprints(status);

-- Tag name sorting
CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);

-- Time entries
CREATE INDEX IF NOT EXISTS idx_time_entries_task_started ON time_entries(task_id, started_at DESC);

-- Task hierarchy
CREATE INDEX IF NOT EXISTS idx_tasks_parent_sort ON tasks(parent_task_id, sort_order, task_number) WHERE parent_task_id IS NOT NULL;

-- Doc hierarchy
CREATE INDEX IF NOT EXISTS idx_docs_parent_sort ON docs(parent_id, sort_order, created_at) WHERE parent_id IS NOT NULL;

-- Workspace created date
CREATE INDEX IF NOT EXISTS idx_workspaces_created ON workspaces(created_at);

-- Category filtering
CREATE INDEX IF NOT EXISTS idx_categories_ws_type ON categories(workspace_id, type);

-- User role/approval
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_approved ON users(approved);

-- Task priority (if not covered by composite)
CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority) WHERE priority = 'Important';

-- ============================================================================
-- 3. ADD CIRCULAR REFERENCE CHECK TRIGGERS
-- ============================================================================

-- Task parent cycle check
CREATE OR REPLACE FUNCTION check_task_parent_cycle() RETURNS trigger AS $$
DECLARE
  current_id TEXT;
  depth INTEGER := 0;
BEGIN
  IF NEW.parent_task_id IS NULL THEN
    RETURN NEW;
  END IF;
  
  current_id := NEW.parent_task_id;
  WHILE current_id IS NOT NULL AND depth < 100 LOOP
    IF current_id = NEW.id THEN
      RAISE EXCEPTION 'Circular task parent reference detected';
    END IF;
    SELECT parent_task_id INTO current_id FROM tasks WHERE id = current_id;
    depth := depth + 1;
  END LOOP;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS check_task_parent_cycle_trigger ON tasks;
CREATE TRIGGER check_task_parent_cycle_trigger 
  BEFORE INSERT OR UPDATE OF parent_task_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION check_task_parent_cycle();

-- Doc parent cycle check
CREATE OR REPLACE FUNCTION check_doc_parent_cycle() RETURNS trigger AS $$
DECLARE
  current_id TEXT;
  depth INTEGER := 0;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  
  current_id := NEW.parent_id;
  WHILE current_id IS NOT NULL AND depth < 100 LOOP
    IF current_id = NEW.id THEN
      RAISE EXCEPTION 'Circular document parent reference detected';
    END IF;
    SELECT parent_id INTO current_id FROM docs WHERE id = current_id;
    depth := depth + 1;
  END LOOP;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS check_doc_parent_cycle_trigger ON docs;
CREATE TRIGGER check_doc_parent_cycle_trigger 
  BEFORE INSERT OR UPDATE OF parent_id ON docs
  FOR EACH ROW EXECUTE FUNCTION check_doc_parent_cycle();

-- Category parent cycle check
CREATE OR REPLACE FUNCTION check_category_parent_cycle() RETURNS trigger AS $$
DECLARE
  current_id TEXT;
  depth INTEGER := 0;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  
  current_id := NEW.parent_id;
  WHILE current_id IS NOT NULL AND depth < 100 LOOP
    IF current_id = NEW.id THEN
      RAISE EXCEPTION 'Circular category parent reference detected';
    END IF;
    SELECT parent_id INTO current_id FROM categories WHERE id = current_id;
    depth := depth + 1;
  END LOOP;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS check_category_parent_cycle_trigger ON categories;
CREATE TRIGGER check_category_parent_cycle_trigger 
  BEFORE INSERT OR UPDATE OF parent_id ON categories
  FOR EACH ROW EXECUTE FUNCTION check_category_parent_cycle();

-- ============================================================================
-- DONE
-- ============================================================================
