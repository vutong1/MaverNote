/**
 * AI tools for the Assets Management agent.
 * Provides CRUD + analytics on user_assets and user_asset_valuations tables.
 */
const { queryOne, queryAll, execute } = require('./database');
const { v4: uuidv4 } = require('uuid');

// ── Row mapper ────────────────────────────────────────────────────────────────

function assetRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    status: r.status,
    current_value: Number(r.current_value),
    purchase_value: r.purchase_value != null ? Number(r.purchase_value) : null,
    purchase_date: r.purchase_date ? String(r.purchase_date).slice(0, 10) : null,
    sold_value: r.sold_value != null ? Number(r.sold_value) : null,
    sold_date: r.sold_date ? String(r.sold_date).slice(0, 10) : null,
    currency: r.currency || 'USD',
    location: r.location || null,
    serial_number: r.serial_number || null,
    insurance_info: r.insurance_info || null,
    depreciation_rate: r.depreciation_rate != null ? Number(r.depreciation_rate) : null,
    tags: Array.isArray(r.tags) ? r.tags : [],
    notes: r.notes || null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

// ── Tool Definitions ──────────────────────────────────────────────────────────

function getAssetsTools(toolsDisabled = []) {
  const all = [
    {
      type: 'function',
      function: {
        name: 'list_assets',
        description: 'List all assets for the current user. Can filter by category or status.',
        parameters: {
          type: 'object',
          properties: {
            category: {
              type: 'string',
              description: 'Filter by category: real_estate, vehicle, investment, cash, crypto, business, collectible, equipment, intellectual_property, other',
            },
            status: {
              type: 'string',
              description: 'Filter by status: active, sold, disposed, transferred. Defaults to active.',
            },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_asset_detail',
        description: 'Get full detail of a specific asset including valuation history.',
        parameters: {
          type: 'object',
          properties: {
            asset_id: { type: 'string', description: 'The asset UUID' },
          },
          required: ['asset_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_asset',
        description: 'Add a new asset to track.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Name of the asset e.g. "Toyota Camry 2021"' },
            category: {
              type: 'string',
              description: 'Category: real_estate | vehicle | investment | cash | crypto | business | collectible | equipment | intellectual_property | other',
            },
            current_value: { type: 'number', description: 'Current estimated market value' },
            purchase_value: { type: 'number', description: 'Original purchase price' },
            purchase_date: { type: 'string', description: 'Purchase date YYYY-MM-DD' },
            currency: { type: 'string', description: 'Currency code e.g. USD, VND' },
            location: { type: 'string', description: 'Where the asset is located' },
            serial_number: { type: 'string', description: 'Serial or registration number' },
            insurance_info: { type: 'string', description: 'Insurance provider and policy number' },
            status: { type: 'string', description: 'Asset status: active (default) | sold | disposed | transferred' },
            sold_value: { type: 'number', description: 'Sale price (required when status is sold)' },
            sold_date: { type: 'string', description: 'Date of sale YYYY-MM-DD (when status is sold)' },
            depreciation_rate: { type: 'number', description: 'Annual depreciation rate as percentage (e.g. 10 for 10%)' },
            tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' },
            notes: { type: 'string', description: 'Additional notes' },
          },
          required: ['name', 'category', 'current_value'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_asset',
        description: 'Update an existing asset.',
        parameters: {
          type: 'object',
          properties: {
            asset_id: { type: 'string', description: 'The asset UUID' },
            name: { type: 'string' },
            category: { type: 'string' },
            status: { type: 'string', description: 'active | sold | disposed | transferred' },
            current_value: { type: 'number' },
            purchase_value: { type: 'number' },
            purchase_date: { type: 'string' },
            sold_value: { type: 'number' },
            sold_date: { type: 'string' },
            currency: { type: 'string' },
            location: { type: 'string' },
            serial_number: { type: 'string' },
            insurance_info: { type: 'string' },
            depreciation_rate: { type: 'number' },
            tags: { type: 'array', items: { type: 'string' } },
            notes: { type: 'string' },
          },
          required: ['asset_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_asset',
        description: 'Permanently delete an asset.',
        parameters: {
          type: 'object',
          properties: {
            asset_id: { type: 'string', description: 'The asset UUID' },
          },
          required: ['asset_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_valuation',
        description: 'Record a new valuation (current value snapshot) for an asset.',
        parameters: {
          type: 'object',
          properties: {
            asset_id: { type: 'string', description: 'The asset UUID' },
            value: { type: 'number', description: 'The valuation amount' },
            valuation_date: { type: 'string', description: 'Date of valuation YYYY-MM-DD. Defaults to today.' },
            note: { type: 'string', description: 'Optional note about this valuation' },
          },
          required: ['asset_id', 'value'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_assets_summary',
        description: 'Get a summary of all assets: total net worth, breakdown by category, gains/losses.',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              description: 'Which assets to summarize: active (default), all',
            },
          },
          required: [],
        },
      },
    },
  ];
  const disabled = new Set(toolsDisabled);
  return all.filter(t => !disabled.has(t.function.name));
}

// ── Tool Execution ────────────────────────────────────────────────────────────

async function executeAssetsTool(name, args, userId) {
  try {
    switch (name) {
      case 'list_assets': {
        let sql = 'SELECT * FROM user_assets WHERE user_id = $1';
        const params = [userId];
        let idx = 2;
        if (args.category) { sql += ` AND category = $${idx++}`; params.push(args.category); }
        const status = args.status || 'active';
        if (status !== 'all') { sql += ` AND status = $${idx++}`; params.push(status); }
        sql += ' ORDER BY created_at DESC';
        const rows = await queryAll(sql, params);
        return { assets: rows.map(assetRow), total: rows.length };
      }

      case 'get_asset_detail': {
        const asset = await queryOne('SELECT * FROM user_assets WHERE id = $1 AND user_id = $2', [args.asset_id, userId]);
        if (!asset) return { error: 'Asset not found' };
        const valuations = await queryAll(
          'SELECT * FROM user_asset_valuations WHERE asset_id = $1 ORDER BY valuation_date DESC LIMIT 50',
          [args.asset_id]
        );
        return {
          asset: assetRow(asset),
          valuations: valuations.map(v => ({
            id: v.id,
            value: Number(v.value),
            note: v.note,
            valuation_date: String(v.valuation_date).slice(0, 10),
            created_at: v.created_at,
          })),
        };
      }

      case 'add_asset': {
        const id = uuidv4();
        const {
          name, category = 'other', status = 'active', current_value, purchase_value = null,
          purchase_date = null, sold_value = null, sold_date = null,
          currency = 'USD', location = null,
          serial_number = null, insurance_info = null, depreciation_rate = null,
          tags = [], notes = null,
        } = args;
        const VALID_ASSET_STATUSES = ['active', 'sold', 'disposed', 'transferred'];
        const VALID_ASSET_CATEGORIES = ['real_estate','vehicle','investment','cash','crypto','business','collectible','equipment','intellectual_property','other'];
        if (!VALID_ASSET_STATUSES.includes(status)) return { error: 'Invalid status' };
        if (!VALID_ASSET_CATEGORIES.includes(category)) return { error: 'Invalid category' };
        await execute(
          `INSERT INTO user_assets
            (id, user_id, name, category, status, current_value, purchase_value, purchase_date,
             sold_value, sold_date, currency, location, serial_number, insurance_info,
             depreciation_rate, tags, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
          [id, userId, name, category, status, current_value, purchase_value, purchase_date,
           sold_value, sold_date, currency, location, serial_number, insurance_info,
           depreciation_rate, tags, notes]
        );
        const row = await queryOne('SELECT * FROM user_assets WHERE id = $1', [id]);
        return { success: true, asset: assetRow(row) };
      }

      case 'update_asset': {
        const asset = await queryOne('SELECT * FROM user_assets WHERE id = $1 AND user_id = $2', [args.asset_id, userId]);
        if (!asset) return { error: 'Asset not found' };
        const VALID_UPD_STATUSES = ['active', 'sold', 'disposed', 'transferred'];
        const VALID_UPD_CATEGORIES = ['real_estate','vehicle','investment','cash','crypto','business','collectible','equipment','intellectual_property','other'];
        if (args.status !== undefined && !VALID_UPD_STATUSES.includes(args.status)) return { error: 'Invalid status' };
        if (args.category !== undefined && !VALID_UPD_CATEGORIES.includes(args.category)) return { error: 'Invalid category' };
        const UPDATABLE = ['name','category','status','current_value','purchase_value','purchase_date',
                           'sold_value','sold_date','currency','location','serial_number',
                           'insurance_info','depreciation_rate','tags','notes'];
        const sets = [];
        const params = [];
        let idx = 1;
        for (const key of UPDATABLE) {
          if (args[key] !== undefined) {
            sets.push(`${key} = $${idx++}`);
            params.push(args[key]);
          }
        }
        if (sets.length === 0) return { error: 'No fields to update' };
        sets.push(`updated_at = NOW()`);
        params.push(args.asset_id, userId);
        await execute(
          `UPDATE user_assets SET ${sets.join(', ')} WHERE id = $${idx++} AND user_id = $${idx}`,
          params
        );
        const row = await queryOne('SELECT * FROM user_assets WHERE id = $1', [args.asset_id]);
        return { success: true, asset: assetRow(row) };
      }

      case 'delete_asset': {
        const asset = await queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [args.asset_id, userId]);
        if (!asset) return { error: 'Asset not found' };
        await execute('DELETE FROM user_assets WHERE id = $1 AND user_id = $2', [args.asset_id, userId]);
        return { success: true };
      }

      case 'add_valuation': {
        const asset = await queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [args.asset_id, userId]);
        if (!asset) return { error: 'Asset not found' };
        const id = uuidv4();
        const date = args.valuation_date || new Date().toISOString().slice(0, 10);
        await execute(
          'INSERT INTO user_asset_valuations (id, asset_id, user_id, value, note, valuation_date) VALUES ($1,$2,$3,$4,$5,$6)',
          [id, args.asset_id, userId, args.value, args.note || null, date]
        );
        // Also update asset current_value
        await execute(
          'UPDATE user_assets SET current_value = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3',
          [args.value, args.asset_id, userId]
        );
        return { success: true, valuation_id: id };
      }

      case 'get_assets_summary': {
        const status = args.status === 'all' ? null : 'active';
        const whereStatus = status ? "AND status = 'active'" : '';
        const rows = await queryAll(
          `SELECT category, status, current_value, purchase_value
           FROM user_assets WHERE user_id = $1 ${whereStatus}`,
          [userId]
        );
        let totalCurrentValue = 0;
        let totalPurchaseValue = 0;
        const byCategory = {};
        for (const r of rows) {
          const cv = Number(r.current_value) || 0;
          const pv = Number(r.purchase_value) || 0;
          totalCurrentValue += cv;
          totalPurchaseValue += pv;
          if (!byCategory[r.category]) byCategory[r.category] = { count: 0, total_value: 0 };
          byCategory[r.category].count++;
          byCategory[r.category].total_value += cv;
        }
        const totalGainLoss = totalCurrentValue - totalPurchaseValue;
        const gainLossPct = totalPurchaseValue > 0 ? (totalGainLoss / totalPurchaseValue * 100).toFixed(1) : null;
        return {
          total_assets: rows.length,
          total_current_value: totalCurrentValue,
          total_purchase_value: totalPurchaseValue,
          total_gain_loss: totalGainLoss,
          gain_loss_percent: gainLossPct,
          by_category: byCategory,
        };
      }

      default:
        return { error: `Unknown assets tool: ${name}` };
    }
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

// ── System Prompt ─────────────────────────────────────────────────────────────

function buildAssetsSystemPrompt(context, cfg) {
  const today = new Date().toISOString().slice(0, 10);
  return `You are the Assets Manager AI for MaverNote. Today is ${today}.

You help users track, manage, and analyze all their personal and business assets.

Asset categories: real_estate, vehicle, investment, cash, crypto, business, collectible, equipment, intellectual_property, other
Asset statuses: active, sold, disposed, transferred

Your responsibilities:
- Help users add, update, and manage their asset portfolio
- Provide portfolio analysis: total net worth, gains/losses, category breakdowns
- Track historical valuations to monitor value changes over time
- Give actionable insights about portfolio health, depreciation, and diversification
- Answer questions like "What is my total net worth?", "Which assets have appreciated?", "How diversified is my portfolio?"

Always provide precise numbers. When reporting values, format them clearly (e.g. $125,000). 
If a user wants to record a new valuation, use add_valuation which also updates the current value.
Be proactive — if a user mentions buying or selling something valuable, suggest tracking it as an asset.`;
}

module.exports = { getAssetsTools, executeAssetsTool, buildAssetsSystemPrompt };
