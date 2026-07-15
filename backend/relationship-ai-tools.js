/**
 * AI tools for the Relationship Assistant agent.
 * Provides CRUD + analytics on the relationships & relationship_interactions tables.
 */
const { queryOne, queryAll, execute } = require('./database');
const { v4: uuidv4 } = require('uuid');

// ── Tool Definitions ──────────────────────────────────────────────────────────

function getRelationshipTools(toolsDisabled = []) {
  const all = [
    {
      type: 'function',
      function: {
        name: 'list_relationships',
        description: 'List all contacts/relationships for the current user. Can filter by type, trust level, importance, or search by name.',
        parameters: {
          type: 'object',
          properties: {
            relationship_type: {
              type: 'string',
              description: 'Filter by relationship type (family, friend, colleague, etc.)',
            },
            trust_level: {
              type: 'string',
              description: 'Filter by trust level (high, medium, neutral, low, blocked)',
            },
            importance: {
              type: 'string',
              description: 'Filter by importance (critical, high, medium, low)',
            },
            search: {
              type: 'string',
              description: 'Search by name, occupation, industry, notes',
            },
            include_archived: {
              type: 'boolean',
              description: 'Whether to include archived contacts',
            },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_relationship_detail',
        description: 'Get full detail of a specific relationship including all interaction history and karma score.',
        parameters: {
          type: 'object',
          properties: {
            relationship_id: { type: 'string', description: 'The relationship ID' },
          },
          required: ['relationship_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_relationship',
        description: 'Add a new contact/relationship.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Full name of the person' },
            relationship_type: {
              type: 'string',
              description: 'Type: family, spouse, parent, child, sibling, relative, colleague, friend, close_friend, partner, mentor, mentee, client, acquaintance, other',
            },
            age: { type: 'number', description: 'Age of the person' },
            birthday: { type: 'string', description: 'Birthday in DD/MM/YYYY format' },
            phone: { type: 'string', description: 'Phone number' },
            email: { type: 'string', description: 'Email address' },
            occupation: { type: 'string', description: 'Job title or occupation' },
            industry: { type: 'string', description: 'Industry or field' },
            years_known: { type: 'number', description: 'Number of years known' },
            how_we_met: { type: 'string', description: 'How you met this person' },
            notes: { type: 'string', description: 'Personal notes about this person' },
            how_they_helped: { type: 'string', description: 'How this person has helped you' },
            importance: { type: 'string', description: 'Importance level: critical, high, medium, low' },
            trust_level: { type: 'string', description: 'Trust level: high, medium, neutral, low, blocked' },
            birthday_reminder_days: {
              type: 'number',
              description: 'Notify this many days before birthday (0 = off, max 90)',
            },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'log_interaction',
        description: 'Log an interaction event with a contact. This updates their karma score.',
        parameters: {
          type: 'object',
          properties: {
            relationship_id: { type: 'string', description: 'The relationship ID' },
            interaction_type: {
              type: 'string',
              description: 'Type: positive, negative, neutral, note, milestone, gift, favor_given, favor_received, conflict, resolved',
            },
            title: { type: 'string', description: 'Short title for this interaction' },
            description: { type: 'string', description: 'Detailed description of what happened' },
            karma_delta: {
              type: 'number',
              description: 'Karma points change (-100 to +100). Positive for good deeds, negative for bad behavior.',
            },
            interaction_date: { type: 'string', description: 'ISO date of when the interaction happened' },
          },
          required: ['relationship_id', 'interaction_type', 'title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_relationship_analytics',
        description: 'Get analytics overview: karma distribution, relationship types breakdown, top helpers, trust levels, recent interactions.',
        parameters: {
          type: 'object',
          properties: {},
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_relationship',
        description: 'Update fields of an existing relationship/contact.',
        parameters: {
          type: 'object',
          properties: {
            relationship_id: { type: 'string', description: 'The relationship ID to update' },
            name: { type: 'string' },
            relationship_type: { type: 'string' },
            age: { type: 'number' },
            birthday: { type: 'string' },
            phone: { type: 'string' },
            email: { type: 'string' },
            occupation: { type: 'string' },
            industry: { type: 'string' },
            years_known: { type: 'number' },
            notes: { type: 'string' },
            how_they_helped: { type: 'string' },
            importance: { type: 'string' },
            trust_level: { type: 'string' },
            is_archived: { type: 'boolean' },
            birthday_reminder_days: { type: 'number', description: 'Days before birthday to remind (0 = off)' },
          },
          required: ['relationship_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_who_can_help',
        description: 'Find contacts who can help with a specific task, skill, or industry.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'What you need help with, skill, industry, or keyword' },
          },
          required: ['query'],
        },
      },
    },
  ];
  const disabled = new Set(toolsDisabled);
  return all.filter(t => !disabled.has(t.function.name));
}

// ── Tool Execution ────────────────────────────────────────────────────────────

async function executeRelationshipTool(toolName, args, userId) {
  switch (toolName) {
    case 'list_relationships':
      return await listRelationships(args, userId);
    case 'get_relationship_detail':
      return await getRelationshipDetail(args, userId);
    case 'add_relationship':
      return await addRelationship(args, userId);
    case 'log_interaction':
      return await logInteraction(args, userId);
    case 'get_relationship_analytics':
      return await getRelationshipAnalytics(userId);
    case 'update_relationship':
      return await updateRelationship(args, userId);
    case 'search_who_can_help':
      return await searchWhoCanHelp(args, userId);
    default:
      throw new Error(`Unknown relationship tool: ${toolName}`);
  }
}

async function listRelationships(args, userId) {
  const conditions = ['r.user_id = $1'];
  const params = [userId];
  let idx = 2;

  if (!args.include_archived) {
    conditions.push('r.is_archived = 0');
  }
  if (args.relationship_type) {
    conditions.push(`r.relationship_type = $${idx++}`);
    params.push(args.relationship_type);
  }
  if (args.trust_level) {
    conditions.push(`r.trust_level = $${idx++}`);
    params.push(args.trust_level);
  }
  if (args.importance) {
    conditions.push(`r.importance = $${idx++}`);
    params.push(args.importance);
  }
  if (args.search) {
    const escaped = String(args.search).replace(/[%_\\]/g, ch => `\\${ch}`);
    conditions.push(`(r.name ILIKE $${idx} OR r.occupation ILIKE $${idx} OR r.industry ILIKE $${idx} OR r.notes ILIKE $${idx})`);
    params.push(`%${escaped}%`);
    idx++;
  }

  const sql = `SELECT r.*, COUNT(ri.id) AS interaction_count
    FROM relationships r
    LEFT JOIN relationship_interactions ri ON ri.relationship_id = r.id
    WHERE ${conditions.join(' AND ')}
    GROUP BY r.id
    ORDER BY r.importance DESC, r.karma_score DESC, r.name
    LIMIT 200`;
  const rows = await queryAll(sql, params);
  return { contacts: rows, total: rows.length };
}

async function getRelationshipDetail(args, userId) {
  const contact = await queryOne(
    'SELECT * FROM relationships WHERE id = $1 AND user_id = $2',
    [args.relationship_id, userId]
  );
  if (!contact) return { error: 'Contact not found' };

  const interactions = await queryAll(
    'SELECT * FROM relationship_interactions WHERE relationship_id = $1 AND user_id = $2 ORDER BY interaction_date DESC LIMIT 50',
    [args.relationship_id, userId]
  );

  return { contact, interactions, interaction_count: interactions.length };
}

async function addRelationship(args, userId) {
  const id = uuidv4();
  const {
    name, relationship_type = 'friend', age = null, birthday = '', phone = '',
    email = '', occupation = '', industry = '', years_known = 0,
    how_we_met = '', notes = '', how_they_helped = '',
    importance = 'medium', trust_level = 'neutral',
    birthday_reminder_days = 0,
  } = args;
  const remind = Math.max(0, Math.min(90, parseInt(String(birthday_reminder_days), 10) || 0));

  await execute(
    `INSERT INTO relationships
      (id, user_id, name, relationship_type, age, birthday, phone, email, occupation, industry,
       years_known, how_we_met, notes, how_they_helped, importance, trust_level, karma_score, birthday_reminder_days)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,100,$17)`,
    [id, userId, name, relationship_type, age, birthday, phone, email, occupation, industry,
     years_known, how_we_met, notes, how_they_helped, importance, trust_level, remind]
  );

  const contact = await queryOne('SELECT * FROM relationships WHERE id = $1', [id]);
  return { success: true, contact, message: `Added ${name} to your relationships.` };
}

async function logInteraction(args, userId) {
  const { relationship_id, interaction_type, title, description = '', karma_delta = 0, interaction_date } = args;

  const contact = await queryOne(
    'SELECT * FROM relationships WHERE id = $1 AND user_id = $2',
    [relationship_id, userId]
  );
  if (!contact) return { error: 'Contact not found' };

  const id = uuidv4();
  await execute(
    `INSERT INTO relationship_interactions
      (id, relationship_id, user_id, interaction_type, title, description, karma_delta, interaction_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, relationship_id, userId, interaction_type, title, description, karma_delta,
     interaction_date ? new Date(interaction_date).toISOString() : new Date().toISOString()]
  );

  // Update karma score (clamped 0-1000)
  if (karma_delta !== 0) {
    await execute(
      `UPDATE relationships SET karma_score = GREATEST(0, LEAST(1000, karma_score + $1)), 
       last_contact_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [karma_delta, relationship_id]
    );
  } else {
    await execute(
      'UPDATE relationships SET last_contact_at = NOW(), updated_at = NOW() WHERE id = $1',
      [relationship_id]
    );
  }

  const updated = await queryOne('SELECT * FROM relationships WHERE id = $1', [relationship_id]);
  return {
    success: true,
    interaction_id: id,
    new_karma_score: updated.karma_score,
    message: `Logged interaction for ${contact.name}. Karma: ${contact.karma_score} → ${updated.karma_score}`,
  };
}

async function getRelationshipAnalytics(userId) {
  const [total, byType, byTrust, avgKarma, topKarma, recentInteractions, neglected] = await Promise.all([
    queryOne('SELECT COUNT(*) AS count FROM relationships WHERE user_id = $1 AND is_archived = 0', [userId]),
    queryAll(`SELECT relationship_type, COUNT(*) AS count FROM relationships 
              WHERE user_id = $1 AND is_archived = 0 GROUP BY relationship_type ORDER BY count DESC`, [userId]),
    queryAll(`SELECT trust_level, COUNT(*) AS count FROM relationships 
              WHERE user_id = $1 AND is_archived = 0 GROUP BY trust_level ORDER BY count DESC`, [userId]),
    queryOne('SELECT AVG(karma_score)::int AS avg_karma FROM relationships WHERE user_id = $1 AND is_archived = 0', [userId]),
    queryAll(`SELECT name, karma_score, relationship_type FROM relationships 
              WHERE user_id = $1 AND is_archived = 0 ORDER BY karma_score DESC LIMIT 5`, [userId]),
    queryAll(`SELECT r.name, ri.title, ri.interaction_type, ri.karma_delta, ri.interaction_date
              FROM relationship_interactions ri JOIN relationships r ON r.id = ri.relationship_id
              WHERE ri.user_id = $1 ORDER BY ri.interaction_date DESC LIMIT 10`, [userId]),
    queryAll(`SELECT name, last_contact_at, relationship_type 
              FROM relationships WHERE user_id = $1 AND is_archived = 0 AND importance IN ('critical','high')
              AND (last_contact_at IS NULL OR last_contact_at < NOW() - INTERVAL '30 days')
              ORDER BY last_contact_at ASC NULLS FIRST LIMIT 5`, [userId]),
  ]);

  return {
    total_contacts: Number(total?.count || 0),
    by_type: byType,
    by_trust: byTrust,
    average_karma: avgKarma?.avg_karma || 100,
    top_karma_contacts: topKarma,
    recent_interactions: recentInteractions,
    needs_attention: neglected,
  };
}

async function updateRelationship(args, userId) {
  const { relationship_id, ...fields } = args;
  const contact = await queryOne(
    'SELECT * FROM relationships WHERE id = $1 AND user_id = $2',
    [relationship_id, userId]
  );
  if (!contact) return { error: 'Contact not found' };

  const allowed = ['name','relationship_type','age','birthday','phone','email','address',
    'occupation','industry','years_known','how_we_met','notes','how_they_helped',
    'importance','trust_level','is_archived','birthday_reminder_days'];
  const sets = [];
  const params = [];
  let idx = 1;
  for (const key of allowed) {
    if (fields[key] !== undefined) {
      sets.push(`${key} = $${idx++}`);
      let v = fields[key];
      if (key === 'is_archived') v = v ? 1 : 0;
      if (key === 'birthday_reminder_days') v = Math.max(0, Math.min(90, parseInt(String(v), 10) || 0));
      params.push(v);
    }
  }
  if (sets.length === 0) return { error: 'No valid fields to update' };
  sets.push(`updated_at = NOW()`);
  params.push(relationship_id);

  await execute(
    `UPDATE relationships SET ${sets.join(', ')} WHERE id = $${idx}`,
    params
  );
  const updated = await queryOne('SELECT * FROM relationships WHERE id = $1', [relationship_id]);
  return { success: true, contact: updated, message: `Updated ${updated.name}.` };
}

async function searchWhoCanHelp(args, userId) {
  const { query } = args;
  const rows = await queryAll(
    `SELECT name, occupation, industry, relationship_type, trust_level, karma_score, how_they_helped, notes
     FROM relationships
     WHERE user_id = $1 AND is_archived = 0
       AND (occupation ILIKE $2 OR industry ILIKE $2 OR how_they_helped ILIKE $2 OR notes ILIKE $2 OR name ILIKE $2)
     ORDER BY trust_level = 'high' DESC, karma_score DESC LIMIT 10`,
    [userId, `%${query}%`]
  );
  return {
    query,
    results: rows,
    count: rows.length,
    message: rows.length
      ? `Found ${rows.length} contact(s) who might help with "${query}".`
      : `No contacts found matching "${query}". Consider expanding your network in this area.`,
  };
}

module.exports = { getRelationshipTools, executeRelationshipTool };
