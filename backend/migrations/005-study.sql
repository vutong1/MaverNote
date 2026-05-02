-- Study Feature Migration
-- Comprehensive learning management: subjects, roadmaps, quizzes, flashcards, research sessions

-- ============================================================================
-- 1. STUDY SUBJECTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS study_subjects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description     TEXT,
  icon            TEXT DEFAULT '📚',
  color           VARCHAR(20) DEFAULT '#5856d6',
  status          TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'completed', 'paused', 'archived')),
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  target_date     DATE,
  total_study_minutes INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_subjects_user_id  ON study_subjects(user_id);
CREATE INDEX IF NOT EXISTS idx_study_subjects_status   ON study_subjects(user_id, status);

-- ============================================================================
-- 2. STUDY ROADMAP NODES (milestones/steps inside a subject)
-- ============================================================================

CREATE TABLE IF NOT EXISTS study_roadmap_nodes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id      UUID NOT NULL REFERENCES study_subjects(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  description     TEXT,
  status          TEXT NOT NULL DEFAULT 'not_started'
                    CHECK (status IN ('not_started', 'in_progress', 'completed', 'skipped')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  estimated_hours NUMERIC(6,1),
  completed_at    TIMESTAMPTZ,
  resources       JSONB DEFAULT '[]',   -- [{type:'url'|'book'|'video', title, url}]
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_roadmap_subject ON study_roadmap_nodes(subject_id);
CREATE INDEX IF NOT EXISTS idx_study_roadmap_user    ON study_roadmap_nodes(user_id);

-- ============================================================================
-- 3. STUDY SESSIONS (time tracking)
-- ============================================================================

CREATE TABLE IF NOT EXISTS study_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id      UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
  node_id         UUID REFERENCES study_roadmap_nodes(id) ON DELETE SET NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  notes           TEXT,
  session_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  started_at      TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_sessions_user    ON study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_subject ON study_sessions(subject_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_date    ON study_sessions(user_id, session_date DESC);

-- ============================================================================
-- 4. QUIZ SETS
-- ============================================================================

CREATE TABLE IF NOT EXISTS quiz_sets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id      UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
  title           TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description     TEXT,
  source_text     TEXT,      -- raw input text used to generate questions
  source_type     TEXT NOT NULL DEFAULT 'manual'
                    CHECK (source_type IN ('manual', 'ai_text', 'ai_file')),
  question_count  INTEGER NOT NULL DEFAULT 0,
  best_score_pct  NUMERIC(5,2),
  last_attempt_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_sets_user    ON quiz_sets(user_id);
CREATE INDEX IF NOT EXISTS idx_quiz_sets_subject ON quiz_sets(subject_id);

-- ============================================================================
-- 5. QUIZ QUESTIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS quiz_questions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_set_id     UUID NOT NULL REFERENCES quiz_sets(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question        TEXT NOT NULL,
  options         JSONB NOT NULL DEFAULT '[]',  -- [{text, isCorrect}]
  explanation     TEXT,
  difficulty      TEXT NOT NULL DEFAULT 'medium'
                    CHECK (difficulty IN ('easy', 'medium', 'hard')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_set  ON quiz_questions(quiz_set_id);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_user ON quiz_questions(user_id);

-- ============================================================================
-- 6. QUIZ ATTEMPTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_set_id     UUID NOT NULL REFERENCES quiz_sets(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score           INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,
  time_seconds    INTEGER NOT NULL DEFAULT 0,
  answers         JSONB NOT NULL DEFAULT '[]',  -- [{question_id, selected_option_index, correct}]
  completed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_set  ON quiz_attempts(quiz_set_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id, completed_at DESC);

-- ============================================================================
-- 7. FLASHCARD DECKS
-- ============================================================================

CREATE TABLE IF NOT EXISTS flashcard_decks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id      UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
  title           TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description     TEXT,
  source_text     TEXT,      -- raw input used for AI generation
  source_type     TEXT NOT NULL DEFAULT 'manual'
                    CHECK (source_type IN ('manual', 'ai_text', 'ai_file')),
  card_count      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_flashcard_decks_user    ON flashcard_decks(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcard_decks_subject ON flashcard_decks(subject_id);

-- ============================================================================
-- 8. FLASHCARDS (with SM-2 spaced repetition fields)
-- ============================================================================

CREATE TABLE IF NOT EXISTS flashcards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id         UUID NOT NULL REFERENCES flashcard_decks(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  front           TEXT NOT NULL,
  back            TEXT NOT NULL,
  hint            TEXT,
  tags            TEXT[] DEFAULT '{}',
  difficulty      TEXT NOT NULL DEFAULT 'medium'
                    CHECK (difficulty IN ('easy', 'medium', 'hard')),
  -- SM-2 spaced repetition
  interval_days   INTEGER NOT NULL DEFAULT 1,
  easiness_factor NUMERIC(4,2) NOT NULL DEFAULT 2.5,
  repetitions     INTEGER NOT NULL DEFAULT 0,
  next_review_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_reviewed_at TIMESTAMPTZ,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_flashcards_deck       ON flashcards(deck_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_user       ON flashcards(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_review     ON flashcards(user_id, next_review_at);

-- ============================================================================
-- 9. STUDY RESEARCH SESSIONS (AI Research Agent history)
-- ============================================================================

CREATE TABLE IF NOT EXISTS study_research_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id      UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
  title           TEXT NOT NULL DEFAULT 'Research Session',
  messages        JSONB NOT NULL DEFAULT '[]',  -- [{role, content, created_at}]
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_research_user    ON study_research_sessions(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_research_subject ON study_research_sessions(subject_id);
