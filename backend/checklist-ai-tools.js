/**
 * AI tools for the Checklist Assistant.
 * Provides CRUD for checklist_projects, checklists, and checklist_items.
 */
const { queryOne, queryAll, execute } = require('./database');
const { v4: uuidv4 } = require('uuid');

// ── Tool definitions ──────────────────────────────────────────────────────────

function getChecklistTools() {
  return [
    {
      type: 'function',
      function: {
        name: 'list_checklist_projects',
        description: 'List all checklist projects for the current user.',
        parameters: {
          type: 'object',
          properties: {
            include_archived: { type: 'boolean', description: 'Include archived projects (default false).' },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_checklist_project',
        description: 'Create a new checklist project.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Project name.' },
            description: { type: 'string', description: 'Optional description.' },
            color: { type: 'string', description: 'Hex color e.g. #007aff.' },
            icon: { type: 'string', description: 'Optional emoji or icon identifier.' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_checklist_project',
        description: 'Update an existing checklist project.',
        parameters: {
          type: 'object',
          properties: {
            project_id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            color: { type: 'string' },
            icon: { type: 'string' },
            is_archived: { type: 'boolean' },
          },
          required: ['project_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_checklist_project',
        description: 'Delete a checklist project and all its checklists.',
        parameters: {
          type: 'object',
          properties: {
            project_id: { type: 'string' },
          },
          required: ['project_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_checklists',
        description: 'List all checklists within a project.',
        parameters: {
          type: 'object',
          properties: {
            project_id: { type: 'string', description: 'Project ID to list checklists for.' },
            include_archived: { type: 'boolean' },
          },
          required: ['project_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_checklist',
        description: 'Create a new checklist inside a project.',
        parameters: {
          type: 'object',
          properties: {
            project_id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            due_date: { type: 'string', description: 'ISO date string YYYY-MM-DD.' },
            due_time: { type: 'string', description: 'Time HH:MM.' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          },
          required: ['project_id', 'name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_checklist',
        description: 'Update an existing checklist (rename, set due date, mark complete, etc.).',
        parameters: {
          type: 'object',
          properties: {
            checklist_id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            due_date: { type: 'string' },
            due_time: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
            is_completed: { type: 'boolean' },
            is_archived: { type: 'boolean' },
          },
          required: ['checklist_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_checklist',
        description: 'Delete a checklist and all its items.',
        parameters: {
          type: 'object',
          properties: {
            checklist_id: { type: 'string' },
          },
          required: ['checklist_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_checklist_items',
        description: 'List all items in a checklist.',
        parameters: {
          type: 'object',
          properties: {
            checklist_id: { type: 'string' },
          },
          required: ['checklist_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_checklist_item',
        description: 'Add a new item to a checklist.',
        parameters: {
          type: 'object',
          properties: {
            checklist_id: { type: 'string' },
            title: { type: 'string' },
            notes: { type: 'string' },
            due_date: { type: 'string' },
            due_time: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          },
          required: ['checklist_id', 'title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_checklist_item',
        description: 'Update a checklist item (edit title, toggle checked, change due date, etc.).',
        parameters: {
          type: 'object',
          properties: {
            item_id: { type: 'string' },
            title: { type: 'string' },
            notes: { type: 'string' },
            is_checked: { type: 'boolean' },
            due_date: { type: 'string' },
            due_time: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          },
          required: ['item_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_checklist_item',
        description: 'Delete a checklist item.',
        parameters: {
          type: 'object',
          properties: {
            item_id: { type: 'string' },
          },
          required: ['item_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_checklist_summary',
        description: 'Get a summary of all projects with their completion stats.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  ];
}

// ── Tool execution ────────────────────────────────────────────────────────────

async function executeChecklistTool(name, args, userId) {
  try {
    switch (name) {
      case 'list_checklist_projects': {
        const archived = args.include_archived ? undefined : 0;
        const rows = archived === undefined
          ? await queryAll('SELECT * FROM checklist_projects WHERE user_id = $1 ORDER BY sort_order, created_at', [userId])
          : await queryAll('SELECT * FROM checklist_projects WHERE user_id = $1 AND is_archived = 0 ORDER BY sort_order, created_at', [userId]);
        return { projects: rows };
      }

      case 'create_checklist_project': {
        const id = uuidv4();
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklist_projects WHERE user_id = $1', [userId]);
        const sortOrder = (Number(maxRow?.m) || 0) + 1;
        await execute(
          'INSERT INTO checklist_projects (id, user_id, name, description, color, icon, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, userId, args.name, args.description || '', args.color || '#007aff', args.icon || '', sortOrder]
        );
        const row = await queryOne('SELECT * FROM checklist_projects WHERE id = $1', [id]);
        return { success: true, project: row };
      }

      case 'update_checklist_project': {
        const proj = await queryOne('SELECT * FROM checklist_projects WHERE id = $1 AND user_id = $2', [args.project_id, userId]);
        if (!proj) return { error: 'Project not found.' };
        const fields = [];
        const vals = [];
        let i = 1;
        for (const [k, v] of Object.entries({ name: args.name, description: args.description, color: args.color, icon: args.icon })) {
          if (v !== undefined) { fields.push(`${k} = $${i++}`); vals.push(v); }
        }
        if (args.is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(args.is_archived ? 1 : 0); }
        if (fields.length === 0) return { error: 'No fields to update.' };
        fields.push(`updated_at = NOW()`);
        vals.push(args.project_id);
        await execute(`UPDATE checklist_projects SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        const row = await queryOne('SELECT * FROM checklist_projects WHERE id = $1', [args.project_id]);
        return { success: true, project: row };
      }

      case 'delete_checklist_project': {
        const proj = await queryOne('SELECT id FROM checklist_projects WHERE id = $1 AND user_id = $2', [args.project_id, userId]);
        if (!proj) return { error: 'Project not found.' };
        await execute('DELETE FROM checklist_projects WHERE id = $1', [args.project_id]);
        return { success: true };
      }

      case 'list_checklists': {
        const q = args.include_archived
          ? 'SELECT * FROM checklists WHERE project_id = $1 AND user_id = $2 ORDER BY sort_order, created_at'
          : 'SELECT * FROM checklists WHERE project_id = $1 AND user_id = $2 AND is_archived = 0 ORDER BY sort_order, created_at';
        const rows = await queryAll(q, [args.project_id, userId]);
        return { checklists: rows };
      }

      case 'create_checklist': {
        const proj = await queryOne('SELECT id FROM checklist_projects WHERE id = $1 AND user_id = $2', [args.project_id, userId]);
        if (!proj) return { error: 'Project not found.' };
        const id = uuidv4();
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklists WHERE project_id = $1', [args.project_id]);
        const sortOrder = (Number(maxRow?.m) || 0) + 1;
        await execute(
          'INSERT INTO checklists (id, project_id, user_id, name, description, due_date, due_time, priority, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [id, args.project_id, userId, args.name, args.description || '', args.due_date || '', args.due_time || '', args.priority || 'normal', sortOrder]
        );
        const row = await queryOne('SELECT * FROM checklists WHERE id = $1', [id]);
        return { success: true, checklist: row };
      }

      case 'update_checklist': {
        const cl = await queryOne('SELECT * FROM checklists WHERE id = $1 AND user_id = $2', [args.checklist_id, userId]);
        if (!cl) return { error: 'Checklist not found.' };
        const fields = [];
        const vals = [];
        let i = 1;
        for (const [k, v] of Object.entries({ name: args.name, description: args.description, due_date: args.due_date, due_time: args.due_time, priority: args.priority })) {
          if (v !== undefined) { fields.push(`${k} = $${i++}`); vals.push(v); }
        }
        if (args.is_completed !== undefined) { fields.push(`is_completed = $${i++}`); vals.push(args.is_completed ? 1 : 0); }
        if (args.is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(args.is_archived ? 1 : 0); }
        if (fields.length === 0) return { error: 'No fields to update.' };
        fields.push(`updated_at = NOW()`);
        vals.push(args.checklist_id);
        await execute(`UPDATE checklists SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        const row = await queryOne('SELECT * FROM checklists WHERE id = $1', [args.checklist_id]);
        return { success: true, checklist: row };
      }

      case 'delete_checklist': {
        const cl = await queryOne('SELECT id FROM checklists WHERE id = $1 AND user_id = $2', [args.checklist_id, userId]);
        if (!cl) return { error: 'Checklist not found.' };
        await execute('DELETE FROM checklists WHERE id = $1', [args.checklist_id]);
        return { success: true };
      }

      case 'list_checklist_items': {
        const rows = await queryAll('SELECT * FROM checklist_items WHERE checklist_id = $1 ORDER BY sort_order, created_at', [args.checklist_id]);
        return { items: rows };
      }

      case 'add_checklist_item': {
        const cl = await queryOne('SELECT id FROM checklists WHERE id = $1 AND user_id = $2', [args.checklist_id, userId]);
        if (!cl) return { error: 'Checklist not found.' };
        const id = uuidv4();
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklist_items WHERE checklist_id = $1', [args.checklist_id]);
        const sortOrder = (Number(maxRow?.m) || 0) + 1;
        await execute(
          'INSERT INTO checklist_items (id, checklist_id, user_id, title, notes, due_date, due_time, priority, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [id, args.checklist_id, userId, args.title, args.notes || '', args.due_date || '', args.due_time || '', args.priority || 'normal', sortOrder]
        );
        const row = await queryOne('SELECT * FROM checklist_items WHERE id = $1', [id]);
        return { success: true, item: row };
      }

      case 'update_checklist_item': {
        const item = await queryOne('SELECT * FROM checklist_items WHERE id = $1 AND user_id = $2', [args.item_id, userId]);
        if (!item) return { error: 'Item not found.' };
        const fields = [];
        const vals = [];
        let i = 1;
        for (const [k, v] of Object.entries({ title: args.title, notes: args.notes, due_date: args.due_date, due_time: args.due_time, priority: args.priority })) {
          if (v !== undefined) { fields.push(`${k} = $${i++}`); vals.push(v); }
        }
        if (args.is_checked !== undefined) {
          fields.push(`is_checked = $${i++}`); vals.push(args.is_checked ? 1 : 0);
          fields.push(`completed_at = $${i++}`); vals.push(args.is_checked ? new Date().toISOString() : null);
        }
        if (fields.length === 0) return { error: 'No fields to update.' };
        fields.push(`updated_at = NOW()`);
        vals.push(args.item_id);
        await execute(`UPDATE checklist_items SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        const row = await queryOne('SELECT * FROM checklist_items WHERE id = $1', [args.item_id]);
        return { success: true, item: row };
      }

      case 'delete_checklist_item': {
        const item = await queryOne('SELECT id FROM checklist_items WHERE id = $1 AND user_id = $2', [args.item_id, userId]);
        if (!item) return { error: 'Item not found.' };
        await execute('DELETE FROM checklist_items WHERE id = $1', [args.item_id]);
        return { success: true };
      }

      case 'get_checklist_summary': {
        const projects = await queryAll(
          'SELECT id, name, color, icon FROM checklist_projects WHERE user_id = $1 AND is_archived = 0 ORDER BY sort_order',
          [userId]
        );
        const summary = await Promise.all(projects.map(async (p) => {
          const stats = await queryOne(
            `SELECT COUNT(ci.id) AS total_items,
                    SUM(CASE WHEN ci.is_checked = 1 THEN 1 ELSE 0 END) AS checked_items,
                    COUNT(DISTINCT cl.id) AS total_checklists,
                    SUM(CASE WHEN cl.is_completed = 1 THEN 1 ELSE 0 END) AS completed_checklists
             FROM checklists cl
             LEFT JOIN checklist_items ci ON ci.checklist_id = cl.id
             WHERE cl.project_id = $1 AND cl.is_archived = 0`,
            [p.id]
          );
          return {
            ...p,
            total_checklists: Number(stats?.total_checklists || 0),
            completed_checklists: Number(stats?.completed_checklists || 0),
            total_items: Number(stats?.total_items || 0),
            checked_items: Number(stats?.checked_items || 0),
          };
        }));
        return { summary };
      }

      default:
        return { error: `Unknown checklist tool: ${name}` };
    }
  } catch (err) {
    console.error(`[checklist-ai-tools] ${name}:`, err.message);
    return { error: err.message };
  }
}

module.exports = { getChecklistTools, executeChecklistTool };
