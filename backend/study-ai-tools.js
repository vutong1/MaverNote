/**
 * OpenAI tool definitions + execution for the Study Assistant.
 * Covers: subjects, roadmap nodes, quiz generation, flashcard generation,
 * study sessions, and research agent.
 * Per-user isolation via user_id (must be set by server from req.user.id).
 */
const { queryOne, queryAll, execute, transaction } = require('./database');
const { v4: uuidv4 } = require('uuid');

// ── Row serialisers ──────────────────────────────────────────────────────────

function subjectRow(r) {
  return {
    id: r.id, name: r.name, description: r.description, icon: r.icon,
    color: r.color, status: r.status, progressPercent: Number(r.progress_percent),
    targetDate: r.target_date, totalStudyMinutes: Number(r.total_study_minutes),
    notes: r.notes, sortOrder: r.sort_order,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function nodeRow(r) {
  return {
    id: r.id, subjectId: r.subject_id, title: r.title, description: r.description,
    status: r.status, sortOrder: r.sort_order,
    estimatedHours: r.estimated_hours !== null ? Number(r.estimated_hours) : null,
    completedAt: r.completed_at,
    resources: Array.isArray(r.resources) ? r.resources : (typeof r.resources === 'string' ? JSON.parse(r.resources || '[]') : []),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function quizSetRow(r) {
  return {
    id: r.id, subjectId: r.subject_id, title: r.title, description: r.description,
    sourceType: r.source_type, questionCount: Number(r.question_count),
    bestScorePct: r.best_score_pct !== null ? Number(r.best_score_pct) : null,
    lastAttemptAt: r.last_attempt_at,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function questionRow(r) {
  const opts = Array.isArray(r.options) ? r.options : (typeof r.options === 'string' ? JSON.parse(r.options || '[]') : []);
  return {
    id: r.id, quizSetId: r.quiz_set_id, question: r.question,
    options: opts, explanation: r.explanation, difficulty: r.difficulty,
    sortOrder: r.sort_order, createdAt: r.created_at,
  };
}

function deckRow(r) {
  return {
    id: r.id, subjectId: r.subject_id, title: r.title, description: r.description,
    sourceType: r.source_type, cardCount: Number(r.card_count),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function cardRow(r) {
  return {
    id: r.id, deckId: r.deck_id, front: r.front, back: r.back, hint: r.hint,
    tags: Array.isArray(r.tags) ? r.tags : [],
    difficulty: r.difficulty,
    intervalDays: Number(r.interval_days), easinessFactor: Number(r.easiness_factor),
    repetitions: Number(r.repetitions), nextReviewAt: r.next_review_at,
    lastReviewedAt: r.last_reviewed_at, sortOrder: r.sort_order,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

// ── SM-2 spaced repetition algorithm ────────────────────────────────────────
// rating: 0=Again, 1=Hard, 2=Good, 3=Easy
function sm2Update(card, rating) {
  let { interval_days: interval, easiness_factor: ef, repetitions } = card;
  interval = Number(interval) || 1;
  ef = Number(ef) || 2.5;
  repetitions = Number(repetitions) || 0;

  if (rating < 1) {
    // Failed — reset
    interval = 1;
    repetitions = 0;
  } else {
    if (repetitions === 0) interval = 1;
    else if (repetitions === 1) interval = 6;
    else interval = Math.round(interval * ef);
    repetitions += 1;
  }
  // Update EF
  ef = ef + (0.1 - (3 - rating) * (0.08 + (3 - rating) * 0.02));
  if (ef < 1.3) ef = 1.3;

  const nextReview = new Date();
  nextReview.setDate(nextReview.getDate() + interval);

  return {
    interval_days: interval,
    easiness_factor: Math.round(ef * 100) / 100,
    repetitions,
    next_review_at: nextReview.toISOString(),
    last_reviewed_at: new Date().toISOString(),
  };
}

// ── Tool definitions ─────────────────────────────────────────────────────────

function getStudyTools() {
  return [
    {
      type: 'function',
      function: {
        name: 'study_list_subjects',
        description: 'List all study subjects for the user.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_get_subject',
        description: 'Get details of one study subject including its roadmap nodes.',
        parameters: {
          type: 'object',
          properties: { subject_id: { type: 'string' } },
          required: ['subject_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_create_subject',
        description: 'Create a new study subject with an optional roadmap.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            icon: { type: 'string', description: 'Emoji icon' },
            color: { type: 'string', description: 'Hex color' },
            target_date: { type: 'string', description: 'YYYY-MM-DD' },
            roadmap_nodes: {
              type: 'array',
              description: 'Initial roadmap steps',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  estimated_hours: { type: 'number' },
                },
                required: ['title'],
              },
            },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_update_subject',
        description: 'Update a study subject.',
        parameters: {
          type: 'object',
          properties: {
            subject_id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            icon: { type: 'string' },
            color: { type: 'string' },
            status: { type: 'string', enum: ['active', 'completed', 'paused', 'archived'] },
            progress_percent: { type: 'integer', description: '0-100' },
            target_date: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['subject_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_delete_subject',
        description: 'Delete a study subject and all its data.',
        parameters: {
          type: 'object',
          properties: { subject_id: { type: 'string' } },
          required: ['subject_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_add_roadmap_node',
        description: 'Add a step/milestone to a subject\'s roadmap.',
        parameters: {
          type: 'object',
          properties: {
            subject_id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            estimated_hours: { type: 'number' },
            resources: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string', enum: ['url', 'book', 'video', 'article'] },
                  title: { type: 'string' },
                  url: { type: 'string' },
                },
              },
            },
          },
          required: ['subject_id', 'title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_update_roadmap_node',
        description: 'Update a roadmap node status or details.',
        parameters: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            status: { type: 'string', enum: ['not_started', 'in_progress', 'completed', 'skipped'] },
            estimated_hours: { type: 'number' },
          },
          required: ['node_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_generate_quiz',
        description: 'Generate quiz questions from provided text using AI. Returns the created quiz set with questions.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            source_text: { type: 'string', description: 'Text to generate questions from' },
            subject_id: { type: 'string', description: 'Optional subject to link quiz to' },
            num_questions: { type: 'integer', description: 'Number of questions to generate (5-20, default 10)' },
            difficulty: { type: 'string', enum: ['easy', 'medium', 'hard', 'mixed'], description: 'Difficulty level' },
          },
          required: ['title', 'source_text'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_generate_flashcards',
        description: 'Generate flashcards from provided text using AI.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            source_text: { type: 'string', description: 'Text to generate flashcards from' },
            subject_id: { type: 'string', description: 'Optional subject to link deck to' },
            num_cards: { type: 'integer', description: 'Number of flashcards to generate (5-30, default 15)' },
          },
          required: ['title', 'source_text'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_list_quiz_sets',
        description: 'List all quiz sets for the user.',
        parameters: {
          type: 'object',
          properties: { subject_id: { type: 'string', description: 'Filter by subject' } },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_list_flashcard_decks',
        description: 'List all flashcard decks for the user.',
        parameters: {
          type: 'object',
          properties: { subject_id: { type: 'string', description: 'Filter by subject' } },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_get_due_flashcards',
        description: 'Get flashcards due for review today (spaced repetition).',
        parameters: {
          type: 'object',
          properties: { deck_id: { type: 'string', description: 'Filter by deck' } },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_log_session',
        description: 'Log a study session for time tracking.',
        parameters: {
          type: 'object',
          properties: {
            subject_id: { type: 'string' },
            duration_minutes: { type: 'integer', description: 'Duration in minutes' },
            notes: { type: 'string' },
            session_date: { type: 'string', description: 'YYYY-MM-DD (default: today)' },
          },
          required: ['subject_id', 'duration_minutes'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_get_stats',
        description: 'Get study statistics: total time, subjects, sessions per day.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'study_research',
        description: 'Research a topic in depth. Returns a comprehensive explanation with key concepts, learning path, and resources.',
        parameters: {
          type: 'object',
          properties: {
            topic: { type: 'string', description: 'Topic to research' },
            depth: { type: 'string', enum: ['overview', 'detailed', 'expert'], description: 'Depth of research' },
            subject_id: { type: 'string', description: 'Optional subject context' },
          },
          required: ['topic'],
        },
      },
    },
  ];
}

// ── Tool execution ────────────────────────────────────────────────────────────

async function executeStudyTool(name, args, userId) {
  switch (name) {
    case 'study_list_subjects': {
      const rows = await queryAll(
        'SELECT * FROM study_subjects WHERE user_id = $1 ORDER BY sort_order, created_at',
        [userId]
      );
      // Attach session minutes from study_sessions
      const minutesMap = {};
      if (rows.length > 0) {
        const ids = rows.map(r => r.id);
        const mins = await queryAll(
          'SELECT subject_id, SUM(duration_minutes)::int AS total FROM study_sessions WHERE user_id = $1 AND subject_id = ANY($2::uuid[]) GROUP BY subject_id',
          [userId, ids]
        );
        for (const m of mins) minutesMap[m.subject_id] = m.total;
      }
      return { subjects: rows.map(r => ({ ...subjectRow(r), totalStudyMinutes: minutesMap[r.id] || Number(r.total_study_minutes) })) };
    }

    case 'study_get_subject': {
      const sub = await queryOne('SELECT * FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      if (!sub) return { error: 'Subject not found' };
      const nodes = await queryAll('SELECT * FROM study_roadmap_nodes WHERE subject_id = $1 ORDER BY sort_order, created_at', [args.subject_id]);
      return { subject: subjectRow(sub), nodes: nodes.map(nodeRow) };
    }

    case 'study_create_subject': {
      const id = uuidv4();
      const maxOrder = await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM study_subjects WHERE user_id = $1', [userId]);
      await execute(
        'INSERT INTO study_subjects (id, user_id, name, description, icon, color, target_date, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, userId, String(args.name).trim(), args.description || null, args.icon || '📚', args.color || '#5856d6', args.target_date || null, maxOrder.next]
      );
      // Create roadmap nodes if provided
      const nodes = [];
      if (Array.isArray(args.roadmap_nodes)) {
        for (let i = 0; i < args.roadmap_nodes.length; i++) {
          const n = args.roadmap_nodes[i];
          if (!n.title) continue;
          const nid = uuidv4();
          await execute(
            'INSERT INTO study_roadmap_nodes (id, subject_id, user_id, title, description, estimated_hours, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [nid, id, userId, String(n.title).trim(), n.description || null, n.estimated_hours || null, i]
          );
          nodes.push({ id: nid, title: n.title });
        }
      }
      const sub = await queryOne('SELECT * FROM study_subjects WHERE id = $1', [id]);
      return { subject: subjectRow(sub), nodes_created: nodes.length };
    }

    case 'study_update_subject': {
      const sub = await queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      if (!sub) return { error: 'Subject not found' };
      const fields = [];
      const params = [];
      let idx = 1;
      const allowed = ['name', 'description', 'icon', 'color', 'status', 'target_date', 'notes'];
      for (const k of allowed) {
        if (args[k] !== undefined) {
          fields.push(`${k} = $${idx++}`);
          params.push(args[k]);
        }
      }
      if (args.progress_percent !== undefined) {
        const pct = Math.max(0, Math.min(100, parseInt(args.progress_percent, 10) || 0));
        fields.push(`progress_percent = $${idx++}`);
        params.push(pct);
      }
      if (fields.length === 0) return { error: 'No fields to update' };
      fields.push(`updated_at = NOW()`);
      params.push(args.subject_id);
      await execute(`UPDATE study_subjects SET ${fields.join(', ')} WHERE id = $${idx}`, params);
      const updated = await queryOne('SELECT * FROM study_subjects WHERE id = $1', [args.subject_id]);
      return { subject: subjectRow(updated) };
    }

    case 'study_delete_subject': {
      const sub = await queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      if (!sub) return { error: 'Subject not found' };
      await execute('DELETE FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      return { ok: true };
    }

    case 'study_add_roadmap_node': {
      const sub = await queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      if (!sub) return { error: 'Subject not found' };
      const maxOrder = await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM study_roadmap_nodes WHERE subject_id = $1', [args.subject_id]);
      const id = uuidv4();
      const resources = Array.isArray(args.resources) ? JSON.stringify(args.resources) : '[]';
      await execute(
        'INSERT INTO study_roadmap_nodes (id, subject_id, user_id, title, description, estimated_hours, resources, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, args.subject_id, userId, String(args.title).trim(), args.description || null, args.estimated_hours || null, resources, maxOrder.next]
      );
      const node = await queryOne('SELECT * FROM study_roadmap_nodes WHERE id = $1', [id]);
      return { node: nodeRow(node) };
    }

    case 'study_update_roadmap_node': {
      const node = await queryOne('SELECT id FROM study_roadmap_nodes WHERE id = $1 AND user_id = $2', [args.node_id, userId]);
      if (!node) return { error: 'Node not found' };
      const fields = [];
      const params = [];
      let idx = 1;
      if (args.title !== undefined) { fields.push(`title = $${idx++}`); params.push(String(args.title).trim()); }
      if (args.description !== undefined) { fields.push(`description = $${idx++}`); params.push(args.description); }
      if (args.status !== undefined) { fields.push(`status = $${idx++}`); params.push(args.status); }
      if (args.estimated_hours !== undefined) { fields.push(`estimated_hours = $${idx++}`); params.push(args.estimated_hours); }
      if (args.status === 'completed') { fields.push(`completed_at = $${idx++}`); params.push(new Date().toISOString()); }
      if (fields.length === 0) return { error: 'No fields to update' };
      fields.push(`updated_at = NOW()`);
      params.push(args.node_id);
      await execute(`UPDATE study_roadmap_nodes SET ${fields.join(', ')} WHERE id = $${idx}`, params);
      const updated = await queryOne('SELECT * FROM study_roadmap_nodes WHERE id = $1', [args.node_id]);
      return { node: nodeRow(updated) };
    }

    case 'study_generate_quiz': {
      // Return instructions for the AI to generate the quiz (tools-within-tools pattern)
      // This tool tells the AI: here is the format, generate the quiz as JSON
      return {
        instruction: 'GENERATE_QUIZ',
        title: args.title,
        source_text: args.source_text ? args.source_text.slice(0, 15000) : '',
        subject_id: args.subject_id || null,
        num_questions: Math.min(20, Math.max(5, parseInt(args.num_questions, 10) || 10)),
        difficulty: args.difficulty || 'mixed',
        user_id: userId,
      };
    }

    case 'study_generate_flashcards': {
      return {
        instruction: 'GENERATE_FLASHCARDS',
        title: args.title,
        source_text: args.source_text ? args.source_text.slice(0, 15000) : '',
        subject_id: args.subject_id || null,
        num_cards: Math.min(30, Math.max(5, parseInt(args.num_cards, 10) || 15)),
        user_id: userId,
      };
    }

    case 'study_list_quiz_sets': {
      let sql = 'SELECT * FROM quiz_sets WHERE user_id = $1';
      const params = [userId];
      if (args.subject_id) { sql += ' AND subject_id = $2'; params.push(args.subject_id); }
      sql += ' ORDER BY created_at DESC';
      const rows = await queryAll(sql, params);
      return { quiz_sets: rows.map(quizSetRow) };
    }

    case 'study_list_flashcard_decks': {
      let sql = 'SELECT * FROM flashcard_decks WHERE user_id = $1';
      const params = [userId];
      if (args.subject_id) { sql += ' AND subject_id = $2'; params.push(args.subject_id); }
      sql += ' ORDER BY created_at DESC';
      const rows = await queryAll(sql, params);
      return { decks: rows.map(deckRow) };
    }

    case 'study_get_due_flashcards': {
      let sql = 'SELECT * FROM flashcards WHERE user_id = $1 AND next_review_at <= NOW()';
      const params = [userId];
      if (args.deck_id) { sql += ' AND deck_id = $2'; params.push(args.deck_id); }
      sql += ' ORDER BY next_review_at LIMIT 50';
      const rows = await queryAll(sql, params);
      return { cards: rows.map(cardRow), count: rows.length };
    }

    case 'study_log_session': {
      const sub = await queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [args.subject_id, userId]);
      if (!sub) return { error: 'Subject not found' };
      const id = uuidv4();
      const dur = Math.max(1, parseInt(args.duration_minutes, 10) || 0);
      const date = args.session_date || new Date().toISOString().split('T')[0];
      await execute(
        'INSERT INTO study_sessions (id, user_id, subject_id, duration_minutes, notes, session_date) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, userId, args.subject_id, dur, args.notes || null, date]
      );
      // Update subject total
      await execute(
        'UPDATE study_subjects SET total_study_minutes = total_study_minutes + $1, updated_at = NOW() WHERE id = $2',
        [dur, args.subject_id]
      );
      return { ok: true, session_id: id, duration_minutes: dur };
    }

    case 'study_get_stats': {
      const subjectCount = await queryOne('SELECT COUNT(*)::int AS n FROM study_subjects WHERE user_id = $1', [userId]);
      const sessionStats = await queryOne(
        'SELECT COUNT(*)::int AS sessions, COALESCE(SUM(duration_minutes),0)::int AS total_minutes FROM study_sessions WHERE user_id = $1',
        [userId]
      );
      const quizCount = await queryOne('SELECT COUNT(*)::int AS n FROM quiz_sets WHERE user_id = $1', [userId]);
      const cardCount = await queryOne('SELECT COUNT(*)::int AS n FROM flashcards WHERE user_id = $1', [userId]);
      const dueCards = await queryOne('SELECT COUNT(*)::int AS n FROM flashcards WHERE user_id = $1 AND next_review_at <= NOW()', [userId]);
      const recentSessions = await queryAll(
        'SELECT session_date, SUM(duration_minutes)::int AS minutes FROM study_sessions WHERE user_id = $1 AND session_date >= CURRENT_DATE - INTERVAL \'30 days\' GROUP BY session_date ORDER BY session_date',
        [userId]
      );
      return {
        subjects: subjectCount?.n || 0,
        totalSessions: sessionStats?.sessions || 0,
        totalMinutes: sessionStats?.total_minutes || 0,
        quizSets: quizCount?.n || 0,
        flashcards: cardCount?.n || 0,
        dueFlashcards: dueCards?.n || 0,
        recentActivity: recentSessions,
      };
    }

    case 'study_research': {
      // This tool tells the AI to produce a research report
      return {
        instruction: 'RESEARCH_TOPIC',
        topic: args.topic,
        depth: args.depth || 'detailed',
        subject_id: args.subject_id || null,
        user_id: userId,
      };
    }

    default:
      return { error: `Unknown study tool: ${name}` };
  }
}

// ── Server-side AI generation helpers ────────────────────────────────────────
// These are called directly from server.js routes (not via the tool loop).

/**
 * Generate quiz questions from text using OpenAI.
 * Returns array of {question, options:[{text,isCorrect}], explanation, difficulty}
 */
async function generateQuizWithAI({ title, sourceText, numQuestions, difficulty, subjectId, userId, apiKey, model }) {
  const diffInstructions = difficulty === 'mixed'
    ? 'Mix difficulties: roughly 30% easy, 50% medium, 20% hard.'
    : `All questions should be ${difficulty} difficulty.`;

  const prompt = `You are an expert quiz creator. Based on the following study material, generate exactly ${numQuestions} multiple-choice quiz questions.

${diffInstructions}

Each question must have exactly 4 options, with exactly 1 correct answer.

Study material:
---
${sourceText.slice(0, 12000)}
---

Respond ONLY with valid JSON in this exact format (no markdown, no explanation):
{
  "questions": [
    {
      "question": "Question text here?",
      "options": [
        {"text": "Option A", "isCorrect": false},
        {"text": "Option B", "isCorrect": true},
        {"text": "Option C", "isCorrect": false},
        {"text": "Option D", "isCorrect": false}
      ],
      "explanation": "Brief explanation of why the correct answer is right.",
      "difficulty": "easy|medium|hard"
    }
  ]
}`;

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'gpt-5.4-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`OpenAI error: ${res.status} ${err.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Failed to parse AI quiz response as JSON');
  }

  const questions = parsed.questions || [];
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('AI returned no questions');
  }

  // Save to DB
  const quizId = uuidv4();
  await execute(
    'INSERT INTO quiz_sets (id, user_id, subject_id, title, source_type, question_count) VALUES ($1,$2,$3,$4,$5,$6)',
    [quizId, userId, subjectId || null, title, 'ai_text', questions.length]
  );
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.question || !Array.isArray(q.options)) continue;
    await execute(
      'INSERT INTO quiz_questions (id, quiz_set_id, user_id, question, options, explanation, difficulty, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [uuidv4(), quizId, userId, q.question, JSON.stringify(q.options), q.explanation || null, q.difficulty || 'medium', i]
    );
  }

  const qs = await queryAll('SELECT * FROM quiz_questions WHERE quiz_set_id = $1 ORDER BY sort_order', [quizId]);
  return { id: quizId, title, questions: qs.map(questionRow) };
}

/**
 * Generate flashcards from text using OpenAI.
 */
async function generateFlashcardsWithAI({ title, sourceText, numCards, subjectId, userId, apiKey, model }) {
  const prompt = `You are an expert educator. Based on the following study material, generate exactly ${numCards} flashcards for spaced repetition learning.

Each flashcard should test one specific concept, fact, or term. The back should be concise but complete.

Study material:
---
${sourceText.slice(0, 12000)}
---

Respond ONLY with valid JSON in this exact format (no markdown, no explanation):
{
  "cards": [
    {
      "front": "Question or term on front of card",
      "back": "Answer or definition on back of card",
      "hint": "Optional hint (can be empty string)",
      "difficulty": "easy|medium|hard"
    }
  ]
}`;

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'gpt-5.4-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`OpenAI error: ${res.status} ${err.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Failed to parse AI flashcard response as JSON');
  }

  const cards = parsed.cards || [];
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new Error('AI returned no flashcards');
  }

  // Save to DB
  const deckId = uuidv4();
  await execute(
    'INSERT INTO flashcard_decks (id, user_id, subject_id, title, source_type, card_count) VALUES ($1,$2,$3,$4,$5,$6)',
    [deckId, userId, subjectId || null, title, 'ai_text', cards.length]
  );
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (!c.front || !c.back) continue;
    await execute(
      'INSERT INTO flashcards (id, deck_id, user_id, front, back, hint, difficulty, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [uuidv4(), deckId, userId, c.front, c.back, c.hint || null, c.difficulty || 'medium', i]
    );
  }

  const savedCards = await queryAll('SELECT * FROM flashcards WHERE deck_id = $1 ORDER BY sort_order', [deckId]);
  return { id: deckId, title, cards: savedCards.map(cardRow) };
}

module.exports = {
  getStudyTools,
  executeStudyTool,
  generateQuizWithAI,
  generateFlashcardsWithAI,
  sm2Update,
  cardRow,
  deckRow,
  quizSetRow,
  questionRow,
  subjectRow,
  nodeRow,
};
