/**
 * OpenAI tool definitions + execution for the Money Assistant (Finance page).
 * Per-user isolation via user_id (must be set by server from req.user.id).
 */
const { queryOne, queryAll, execute, transaction } = require('./database');
const { v4: uuidv4 } = require('uuid');

const FINANCE_DISPLAY_CURRENCIES = new Set(['USD', 'VND', 'EUR', 'GBP', 'JPY']);
function normalizeFinanceDisplayCurrency(raw) {
  const u = String(raw || 'USD').trim().toUpperCase();
  return FINANCE_DISPLAY_CURRENCIES.has(u) ? u : 'USD';
}

const DEFAULT_JARS_DATA = [
  { name: 'Necessities', emoji: 'icon:Home', percentage: 55, color: '#007aff', description: 'Essential living expenses: rent, food, utilities, transport', isDefault: true, sortOrder: 0 },
  { name: 'Long-term Savings', emoji: 'icon:PiggyBank', percentage: 10, color: '#34c759', description: 'Savings for future financial freedom & big purchases', isDefault: true, sortOrder: 1 },
  { name: 'Education', emoji: 'icon:BookOpen', percentage: 10, color: '#5856d6', description: 'Learning, courses, books, personal development', isDefault: true, sortOrder: 2 },
  { name: 'Play', emoji: 'icon:PartyPopper', percentage: 10, color: '#ff9500', description: 'Entertainment, hobbies, fun experiences', isDefault: true, sortOrder: 3 },
  { name: 'Financial Freedom', emoji: 'icon:Rocket', percentage: 10, color: '#ff2d55', description: 'Investments that generate passive income', isDefault: true, sortOrder: 4 },
  { name: 'Give', emoji: 'icon:Heart', percentage: 5, color: '#af52de', description: 'Charity, gifts, helping others', isDefault: true, sortOrder: 5 },
];

async function ensureDefaultJars(userId) {
  const existing = await queryOne('SELECT id FROM finance_jars WHERE user_id = $1 LIMIT 1', [userId]);
  if (existing) return;
  for (const j of DEFAULT_JARS_DATA) {
    await execute(
      'INSERT INTO finance_jars (id,user_id,name,emoji,percentage,color,description,is_default,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [uuidv4(), userId, j.name, j.emoji, j.percentage, j.color, j.description, j.isDefault ? 1 : 0, j.sortOrder]
    );
  }
}

function jarRow(r) {
  return {
    id: r.id, name: r.name, emoji: r.emoji, percentage: Number(r.percentage), color: r.color,
    description: r.description, balance: Number(r.balance), isDefault: r.is_default === 1 || r.is_default === true,
    sortOrder: r.sort_order, createdAt: r.created_at,
  };
}

function txRow(r) {
  return { id: r.id, jarId: r.jar_id, type: r.type, amount: Number(r.amount), description: r.description, date: r.date, category: r.category, createdAt: r.created_at };
}

function debtRow(r) {
  return {
    id: r.id, name: r.name, creditor: r.creditor, totalAmount: Number(r.total_amount), remainingAmount: Number(r.remaining_amount),
    interestRate: Number(r.interest_rate), minimumPayment: Number(r.minimum_payment), dueDate: r.due_date, type: r.type, emoji: r.emoji,
    status: r.status, createdAt: r.created_at,
  };
}

function assetRow(r) {
  return {
    id: r.id, name: r.name, type: r.type, currentValue: Number(r.current_value),
    purchaseValue: r.purchase_value !== null ? Number(r.purchase_value) : undefined, purchaseDate: r.purchase_date,
    emoji: r.emoji, description: r.description, createdAt: r.created_at,
  };
}

function goalRow(r) {
  return {
    id: r.id, name: r.name, targetAmount: Number(r.target_amount), currentAmount: Number(r.current_amount), targetDate: r.target_date,
    emoji: r.emoji, color: r.color, description: r.description, status: r.status, createdAt: r.created_at,
  };
}

function getFinanceTools(toolsDisabled = []) {
  const all = [
    {
      type: 'function',
      function: {
        name: 'finance_get_overview',
        description: 'Get net worth, total assets, total debt, monthly income setting, sum of jar balances, and displayCurrency (user\'s chosen ISO 4217 unit).',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_get_settings',
        description: 'Get monthly income and displayCurrency (USD, VND, EUR, GBP, JPY — same as Finance page header).',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_set_monthly_income',
        description: 'Set stored monthly income (number, >= 0).',
        parameters: { type: 'object', properties: { monthly_income: { type: 'number' } }, required: ['monthly_income'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_list_jars',
        description: 'List all money jars (chiếc lọ) with balances.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_create_jar',
        description: 'Create a new jar. emoji like icon:LayoutGrid.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            emoji: { type: 'string' },
            percentage: { type: 'number' },
            color: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_update_jar',
        description: 'Update a jar by id.',
        parameters: {
          type: 'object',
          properties: {
            jar_id: { type: 'string' },
            name: { type: 'string' },
            emoji: { type: 'string' },
            percentage: { type: 'number' },
            color: { type: 'string' },
            description: { type: 'string' },
            balance: { type: 'number' },
          },
          required: ['jar_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_delete_jar',
        description: 'Delete a non-default jar by id.',
        parameters: { type: 'object', properties: { jar_id: { type: 'string' } }, required: ['jar_id'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_distribute_income',
        description: 'Distribute an income amount across jars by their percentage weights (same as Distribute button).',
        parameters: {
          type: 'object',
          properties: {
            amount: { type: 'number' },
            date: { type: 'string', description: 'Optional YYYY-MM-DD for the distribution transaction date (defaults to today)' },
          },
          required: ['amount'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_list_transactions',
        description: 'List recent transactions.',
        parameters: {
          type: 'object',
          properties: {
            limit: { type: 'integer', description: 'Max rows, default 50, max 200' },
            offset: { type: 'integer' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_add_transaction',
        description: 'Add income or expense. Updates jar balance if jar_id is set.',
        parameters: {
          type: 'object',
          properties: {
            jar_id: { type: 'string', description: 'Optional jar UUID' },
            type: { type: 'string', enum: ['income', 'expense'] },
            amount: { type: 'number' },
            description: { type: 'string' },
            date: { type: 'string', description: 'ISO date string; omit for now' },
            category: { type: 'string' },
          },
          required: ['type', 'amount'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_delete_transaction',
        description: 'Delete a transaction by id.',
        parameters: { type: 'object', properties: { transaction_id: { type: 'string' } }, required: ['transaction_id'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_list_debts',
        description: 'List all debts.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_create_debt',
        description: 'Create a debt. type: credit_card | loan | mortgage | personal | other',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            creditor: { type: 'string' },
            total_amount: { type: 'number' },
            remaining_amount: { type: 'number' },
            interest_rate: { type: 'number' },
            minimum_payment: { type: 'number' },
            due_date: { type: 'string' },
            type: { type: 'string' },
            emoji: { type: 'string' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_update_debt',
        description: 'Update a debt by id.',
        parameters: {
          type: 'object',
          properties: {
            debt_id: { type: 'string' },
            name: { type: 'string' },
            creditor: { type: 'string' },
            total_amount: { type: 'number' },
            remaining_amount: { type: 'number' },
            interest_rate: { type: 'number' },
            minimum_payment: { type: 'number' },
            due_date: { type: 'string' },
            type: { type: 'string' },
            emoji: { type: 'string' },
            status: { type: 'string', enum: ['active', 'paid_off'] },
          },
          required: ['debt_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_debt_payment',
        description: 'Record a payment toward a debt (reduces remaining).',
        parameters: { type: 'object', properties: { debt_id: { type: 'string' }, amount: { type: 'number' } }, required: ['debt_id', 'amount'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_delete_debt',
        description: 'Delete a debt by id.',
        parameters: { type: 'object', properties: { debt_id: { type: 'string' } }, required: ['debt_id'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_list_assets',
        description: 'List all assets.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_create_asset',
        description: 'Create an asset. type: cash | investment | real_estate | vehicle | crypto | other',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            type: { type: 'string' },
            current_value: { type: 'number' },
            purchase_value: { type: 'number' },
            purchase_date: { type: 'string' },
            emoji: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_update_asset',
        description: 'Update an asset by id.',
        parameters: {
          type: 'object',
          properties: {
            asset_id: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string' },
            current_value: { type: 'number' },
            purchase_value: { type: 'number' },
            purchase_date: { type: 'string' },
            emoji: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['asset_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_delete_asset',
        description: 'Delete an asset by id.',
        parameters: { type: 'object', properties: { asset_id: { type: 'string' } }, required: ['asset_id'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_list_goals',
        description: 'List financial goals.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_create_goal',
        description: 'Create a savings goal.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            target_amount: { type: 'number' },
            current_amount: { type: 'number' },
            target_date: { type: 'string' },
            emoji: { type: 'string' },
            color: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_update_goal',
        description: 'Update a goal by id.',
        parameters: {
          type: 'object',
          properties: {
            goal_id: { type: 'string' },
            name: { type: 'string' },
            target_amount: { type: 'number' },
            current_amount: { type: 'number' },
            target_date: { type: 'string' },
            emoji: { type: 'string' },
            color: { type: 'string' },
            description: { type: 'string' },
            status: { type: 'string', enum: ['active', 'completed', 'paused'] },
          },
          required: ['goal_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_goal_add_funds',
        description: 'Add amount toward a goal (caps at target).',
        parameters: { type: 'object', properties: { goal_id: { type: 'string' }, amount: { type: 'number' } }, required: ['goal_id', 'amount'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_delete_goal',
        description: 'Delete a goal by id.',
        parameters: { type: 'object', properties: { goal_id: { type: 'string' } }, required: ['goal_id'] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finance_switch_tab',
        description: 'Ask the UI to switch the Finance page tab (client-side).',
        parameters: {
          type: 'object',
          properties: { tab: { type: 'string', enum: ['jars', 'transactions', 'debts', 'assets', 'goals', 'overview'] } },
          required: ['tab'],
        },
      },
    },
    // ── Money Flow tools ──────────────────────────────────────────────────────
    {
      type: 'function',
      function: {
        name: 'moneyflow_list',
        description: 'List all money flow events (upcoming income and expenses). Returns both income and expense events sorted by expected date.',
        parameters: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['income', 'expense', 'all'], description: 'Filter by type (default: all)' },
            include_completed: { type: 'boolean', description: 'Include completed events (default: false)' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'moneyflow_create',
        description: 'Create a new money flow event — an upcoming income or expense. Use this to plan salary receipt, rent payment, loan installment, bonus etc.',
        parameters: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['income', 'expense'], description: 'income or expense' },
            name: { type: 'string', description: 'Event name e.g. "Monthly Salary", "Rent Payment"' },
            amount: { type: 'number', description: 'Amount in USD' },
            expected_date: { type: 'string', description: 'ISO date string YYYY-MM-DD when money is expected to move' },
            recurrence: { type: 'string', enum: ['once', 'daily', 'weekly', 'monthly', 'yearly'], description: 'How often this repeats (default: once)' },
            source: { type: 'string', description: 'Where money comes from (income) or goes to (expense). E.g. "Company ABC", "Landlord", "Bank XYZ"' },
            category: { type: 'string', description: 'Category e.g. "salary", "rent", "utilities", "investment"' },
            jar_id: { type: 'string', description: 'Optional jar UUID to link expense to a specific jar' },
            note: { type: 'string', description: 'Optional note or reminder' },
            is_confirmed: { type: 'boolean', description: 'Is this event certain to happen? (default: true)' },
            emoji: { type: 'string', description: 'Optional emoji like 💰 🏠 💳' },
            color: { type: 'string', description: 'Hex color (default: #34c759 for income, #ff3b30 for expense)' },
          },
          required: ['type', 'name', 'amount', 'expected_date'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'moneyflow_update',
        description: 'Update an existing money flow event by id.',
        parameters: {
          type: 'object',
          properties: {
            event_id: { type: 'string', description: 'Event UUID' },
            type: { type: 'string', enum: ['income', 'expense'] },
            name: { type: 'string' },
            amount: { type: 'number' },
            expected_date: { type: 'string' },
            recurrence: { type: 'string', enum: ['once', 'daily', 'weekly', 'monthly', 'yearly'] },
            source: { type: 'string' },
            category: { type: 'string' },
            jar_id: { type: 'string' },
            note: { type: 'string' },
            is_confirmed: { type: 'boolean' },
            is_completed: { type: 'boolean' },
            emoji: { type: 'string' },
            color: { type: 'string' },
          },
          required: ['event_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'moneyflow_mark_done',
        description: 'Mark a money flow event as completed (money actually moved) or revert to pending.',
        parameters: {
          type: 'object',
          properties: {
            event_id: { type: 'string', description: 'Event UUID' },
            completed: { type: 'boolean', description: 'true = done, false = pending' },
          },
          required: ['event_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'moneyflow_delete',
        description: 'Delete a money flow event by id.',
        parameters: {
          type: 'object',
          properties: { event_id: { type: 'string' } },
          required: ['event_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'moneyflow_analyze',
        description: 'Analyze money flow: compute projected balance, total upcoming income/expense, overdue events, and cash flow health for next N days.',
        parameters: {
          type: 'object',
          properties: {
            days: { type: 'integer', description: 'Forecast horizon in days (default: 30, max: 365)' },
          },
        },
      },
    },
  ];
  if (!toolsDisabled || toolsDisabled.length === 0) return all;
  const disabledSet = new Set(toolsDisabled);
  return all.filter((t) => !disabledSet.has(t.function.name));
}

async function executeFinanceTool(name, args, userId) {
  const a = args && typeof args === 'object' ? args : {};
  try {
    switch (name) {
      case 'finance_get_overview': {
        await ensureDefaultJars(userId);
        const [jars, debts, assets, goals, settings] = await Promise.all([
          queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order', [userId]),
          queryAll('SELECT * FROM finance_debts WHERE user_id = $1', [userId]),
          queryAll('SELECT * FROM finance_assets WHERE user_id = $1', [userId]),
          queryAll('SELECT * FROM finance_goals WHERE user_id = $1', [userId]),
          queryOne('SELECT * FROM finance_settings WHERE user_id = $1', [userId]),
        ]);
        const totalDebt = debts.filter((d) => d.status === 'active').reduce((s, d) => s + Number(d.remaining_amount), 0);
        const totalAssets = assets.reduce((s, x) => s + Number(x.current_value), 0);
        const displayCurrency = normalizeFinanceDisplayCurrency(settings?.display_currency);
        return {
          netWorth: totalAssets - totalDebt,
          totalAssets,
          totalDebt,
          monthlyIncome: settings ? Number(settings.monthly_income) : 0,
          jarBalance: jars.reduce((s, j) => s + Number(j.balance), 0),
          displayCurrency,
        };
      }
      case 'finance_get_settings': {
        const row = await queryOne('SELECT * FROM finance_settings WHERE user_id = $1', [userId]);
        const cur = normalizeFinanceDisplayCurrency(row?.display_currency);
        return { monthlyIncome: row ? Number(row.monthly_income) : 0, displayCurrency: cur };
      }
      case 'finance_set_monthly_income': {
        const income = Math.max(0, Number(a.monthly_income) || 0);
        await execute(
          'INSERT INTO finance_settings (user_id, monthly_income) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET monthly_income = EXCLUDED.monthly_income, updated_at = NOW()',
          [userId, income]
        );
        return { ok: true, monthlyIncome: income };
      }
      case 'finance_list_jars': {
        await ensureDefaultJars(userId);
        const rows = await queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order, created_at', [userId]);
        return { jars: rows.map(jarRow) };
      }
      case 'finance_create_jar': {
        const name = String(a.name || '').trim();
        if (!name) return { error: 'Name is required' };
        const emoji = a.emoji || 'icon:LayoutGrid';
        const percentage = Math.max(0, Number(a.percentage) || 10);
        const color = a.color || '#007aff';
        const description = a.description != null ? String(a.description) : '';
        const maxSort = await queryOne('SELECT COALESCE(MAX(sort_order),0) as m FROM finance_jars WHERE user_id = $1', [userId]);
        const id = uuidv4();
        await execute(
          'INSERT INTO finance_jars (id,user_id,name,emoji,percentage,color,description,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [id, userId, name, emoji, percentage, color, description, (Number(maxSort?.m) || 0) + 1]
        );
        const row = await queryOne('SELECT * FROM finance_jars WHERE id = $1', [id]);
        return { jar: jarRow(row) };
      }
      case 'finance_update_jar': {
        const existing = await queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [a.jar_id, userId]);
        if (!existing) return { error: 'Jar not found' };
        const updates = [];
        const params = [];
        let i = 1;
        if (a.name !== undefined) { updates.push(`name = $${i++}`); params.push(a.name); }
        if (a.emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(a.emoji); }
        if (a.percentage !== undefined) { updates.push(`percentage = $${i++}`); params.push(Math.max(0, Number(a.percentage))); }
        if (a.color !== undefined) { updates.push(`color = $${i++}`); params.push(a.color); }
        if (a.description !== undefined) { updates.push(`description = $${i++}`); params.push(a.description); }
        if (a.balance !== undefined) { updates.push(`balance = $${i++}`); params.push(Math.max(0, Number(a.balance))); }
        if (!updates.length) return { error: 'Nothing to update' };
        updates.push('updated_at = NOW()');
        params.push(a.jar_id);
        await execute(`UPDATE finance_jars SET ${updates.join(', ')} WHERE id = $${i}`, params);
        const row = await queryOne('SELECT * FROM finance_jars WHERE id = $1', [a.jar_id]);
        return { jar: jarRow(row) };
      }
      case 'finance_delete_jar': {
        const existing = await queryOne('SELECT is_default FROM finance_jars WHERE id = $1 AND user_id = $2', [a.jar_id, userId]);
        if (!existing) return { error: 'Jar not found' };
        if (existing.is_default === 1 || existing.is_default === true) return { error: 'Cannot delete default jars' };
        await execute('DELETE FROM finance_jars WHERE id = $1', [a.jar_id]);
        return { ok: true };
      }
      case 'finance_distribute_income': {
        const income = Math.max(0, Number(a.amount) || 0);
        if (!income) return { error: 'Amount must be > 0' };
        const raw = a.date ?? a.distribution_date;
        let txDate = new Date();
        if (raw != null && raw !== '') {
          const s = String(raw).trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
            const [y, mo, d] = s.split('-').map(Number);
            txDate = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0, 0));
          } else {
            const t = new Date(s);
            if (!Number.isNaN(t.getTime())) txDate = t;
          }
        }
        const jars = await queryAll('SELECT * FROM finance_jars WHERE user_id = $1', [userId]);
        await transaction(async (client) => {
          for (const jar of jars) {
            const add = (Number(jar.percentage) / 100) * income;
            await client.execute('UPDATE finance_jars SET balance = balance + $1, updated_at = NOW() WHERE id = $2', [add, jar.id]);
          }
          await client.execute(
            'INSERT INTO finance_transactions (id,user_id,jar_id,type,amount,description,date,category) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [uuidv4(), userId, null, 'income', income, 'Monthly income distribution', txDate, 'income']
          );
        });
        const updated = await queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order', [userId]);
        return { jars: updated.map(jarRow) };
      }
      case 'finance_list_transactions': {
        const limit = Math.min(200, Math.max(1, Number(a.limit) || 50));
        const offset = Math.max(0, Number(a.offset) || 0);
        const rows = await queryAll(
          'SELECT * FROM finance_transactions WHERE user_id = $1 ORDER BY date DESC, created_at DESC LIMIT $2 OFFSET $3',
          [userId, limit, offset]
        );
        return { transactions: rows.map(txRow) };
      }
      case 'finance_add_transaction': {
        const amt = Math.max(0, Number(a.amount) || 0);
        if (!amt) return { error: 'Amount must be > 0' };
        const type = a.type === 'income' ? 'income' : 'expense';
        const jarId = a.jar_id || null;
        if (jarId) {
          const jar = await queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [jarId, userId]);
          if (!jar) return { error: 'Jar not found' };
        }
        const id = uuidv4();
        const txDate = a.date ? new Date(a.date).toISOString() : new Date().toISOString();
        const description = a.description != null ? String(a.description) : '';
        const category = a.category != null ? String(a.category) : '';
        await transaction(async (client) => {
          await client.execute(
            'INSERT INTO finance_transactions (id,user_id,jar_id,type,amount,description,date,category) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [id, userId, jarId, type, amt, description, txDate, category]
          );
          if (jarId && type === 'expense') {
            await client.execute('UPDATE finance_jars SET balance = GREATEST(0, balance - $1), updated_at = NOW() WHERE id = $2', [amt, jarId]);
          } else if (jarId && type === 'income') {
            await client.execute('UPDATE finance_jars SET balance = balance + $1, updated_at = NOW() WHERE id = $2', [amt, jarId]);
          }
        });
        const row = await queryOne('SELECT * FROM finance_transactions WHERE id = $1', [id]);
        return { transaction: txRow(row) };
      }
      case 'finance_delete_transaction': {
        const r = await execute('DELETE FROM finance_transactions WHERE id = $1 AND user_id = $2', [a.transaction_id, userId]);
        if (r.rowCount === 0) return { error: 'Transaction not found' };
        return { ok: true };
      }
      case 'finance_list_debts': {
        const rows = await queryAll('SELECT * FROM finance_debts WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
        return { debts: rows.map(debtRow) };
      }
      case 'finance_create_debt': {
        const name = String(a.name || '').trim();
        if (!name) return { error: 'Name is required' };
        const id = uuidv4();
        const totalAmount = Number(a.total_amount) || 0;
        const remaining = a.remaining_amount !== undefined ? Number(a.remaining_amount) : totalAmount;
        await execute(
          'INSERT INTO finance_debts (id,user_id,name,creditor,total_amount,remaining_amount,interest_rate,minimum_payment,due_date,type,emoji) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
          [
            id, userId, name, a.creditor != null ? String(a.creditor) : '', totalAmount, remaining,
            Number(a.interest_rate) || 0, Number(a.minimum_payment) || 0, a.due_date != null ? String(a.due_date) : '',
            a.type || 'loan', a.emoji || 'icon:CreditCard',
          ]
        );
        const row = await queryOne('SELECT * FROM finance_debts WHERE id = $1', [id]);
        return { debt: debtRow(row) };
      }
      case 'finance_update_debt': {
        const existing = await queryOne('SELECT id FROM finance_debts WHERE id = $1 AND user_id = $2', [a.debt_id, userId]);
        if (!existing) return { error: 'Debt not found' };
        const updates = [];
        const params = [];
        let i = 1;
        if (a.name !== undefined) { updates.push(`name = $${i++}`); params.push(a.name); }
        if (a.creditor !== undefined) { updates.push(`creditor = $${i++}`); params.push(a.creditor); }
        if (a.total_amount !== undefined) { updates.push(`total_amount = $${i++}`); params.push(Number(a.total_amount)); }
        if (a.remaining_amount !== undefined) {
          const rem = Math.max(0, Number(a.remaining_amount));
          updates.push(`remaining_amount = $${i++}`); params.push(rem);
          if (rem === 0) { updates.push(`status = $${i++}`); params.push('paid_off'); }
        }
        if (a.interest_rate !== undefined) { updates.push(`interest_rate = $${i++}`); params.push(Number(a.interest_rate)); }
        if (a.minimum_payment !== undefined) { updates.push(`minimum_payment = $${i++}`); params.push(Number(a.minimum_payment)); }
        if (a.due_date !== undefined) { updates.push(`due_date = $${i++}`); params.push(a.due_date); }
        if (a.type !== undefined) { updates.push(`type = $${i++}`); params.push(a.type); }
        if (a.emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(a.emoji); }
        if (a.status !== undefined) { updates.push(`status = $${i++}`); params.push(a.status); }
        if (!updates.length) return { error: 'Nothing to update' };
        updates.push('updated_at = NOW()');
        params.push(a.debt_id);
        await execute(`UPDATE finance_debts SET ${updates.join(', ')} WHERE id = $${i}`, params);
        const row = await queryOne('SELECT * FROM finance_debts WHERE id = $1', [a.debt_id]);
        return { debt: debtRow(row) };
      }
      case 'finance_debt_payment': {
        const debt = await queryOne('SELECT * FROM finance_debts WHERE id = $1 AND user_id = $2', [a.debt_id, userId]);
        if (!debt) return { error: 'Debt not found' };
        const amount = Math.max(0, Number(a.amount) || 0);
        if (!amount) return { error: 'Amount must be > 0' };
        const newRemaining = Math.max(0, Number(debt.remaining_amount) - amount);
        const newStatus = newRemaining === 0 ? 'paid_off' : 'active';
        await execute('UPDATE finance_debts SET remaining_amount = $1, status = $2, updated_at = NOW() WHERE id = $3', [newRemaining, newStatus, a.debt_id]);
        const row = await queryOne('SELECT * FROM finance_debts WHERE id = $1', [a.debt_id]);
        return { debt: debtRow(row) };
      }
      case 'finance_delete_debt': {
        const r = await execute('DELETE FROM finance_debts WHERE id = $1 AND user_id = $2', [a.debt_id, userId]);
        if (r.rowCount === 0) return { error: 'Debt not found' };
        return { ok: true };
      }
      case 'finance_list_assets': {
        const rows = await queryAll('SELECT * FROM finance_assets WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
        return { assets: rows.map(assetRow) };
      }
      case 'finance_create_asset': {
        const name = String(a.name || '').trim();
        if (!name) return { error: 'Name is required' };
        const id = uuidv4();
        await execute(
          'INSERT INTO finance_assets (id,user_id,name,type,current_value,purchase_value,purchase_date,emoji,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [
            id, userId, name, a.type || 'cash', Number(a.current_value) || 0,
            a.purchase_value !== undefined ? Number(a.purchase_value) : null,
            a.purchase_date != null ? String(a.purchase_date) : '',
            a.emoji || 'icon:Banknote', a.description != null ? String(a.description) : '',
          ]
        );
        const row = await queryOne('SELECT * FROM finance_assets WHERE id = $1', [id]);
        return { asset: assetRow(row) };
      }
      case 'finance_update_asset': {
        const existing = await queryOne('SELECT id FROM finance_assets WHERE id = $1 AND user_id = $2', [a.asset_id, userId]);
        if (!existing) return { error: 'Asset not found' };
        const updates = [];
        const params = [];
        let i = 1;
        if (a.name !== undefined) { updates.push(`name = $${i++}`); params.push(a.name); }
        if (a.type !== undefined) { updates.push(`type = $${i++}`); params.push(a.type); }
        if (a.current_value !== undefined) { updates.push(`current_value = $${i++}`); params.push(Number(a.current_value)); }
        if (a.purchase_value !== undefined) { updates.push(`purchase_value = $${i++}`); params.push(a.purchase_value !== null ? Number(a.purchase_value) : null); }
        if (a.purchase_date !== undefined) { updates.push(`purchase_date = $${i++}`); params.push(a.purchase_date); }
        if (a.emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(a.emoji); }
        if (a.description !== undefined) { updates.push(`description = $${i++}`); params.push(a.description); }
        if (!updates.length) return { error: 'Nothing to update' };
        updates.push('updated_at = NOW()');
        params.push(a.asset_id);
        await execute(`UPDATE finance_assets SET ${updates.join(', ')} WHERE id = $${i}`, params);
        const row = await queryOne('SELECT * FROM finance_assets WHERE id = $1', [a.asset_id]);
        return { asset: assetRow(row) };
      }
      case 'finance_delete_asset': {
        const r = await execute('DELETE FROM finance_assets WHERE id = $1 AND user_id = $2', [a.asset_id, userId]);
        if (r.rowCount === 0) return { error: 'Asset not found' };
        return { ok: true };
      }
      case 'finance_list_goals': {
        const rows = await queryAll('SELECT * FROM finance_goals WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
        return { goals: rows.map(goalRow) };
      }
      case 'finance_create_goal': {
        const name = String(a.name || '').trim();
        if (!name) return { error: 'Name is required' };
        const id = uuidv4();
        await execute(
          'INSERT INTO finance_goals (id,user_id,name,target_amount,current_amount,target_date,emoji,color,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [
            id, userId, name, Number(a.target_amount) || 0, Math.max(0, Number(a.current_amount) || 0),
            a.target_date != null ? String(a.target_date) : '', a.emoji || 'icon:Target', a.color || '#ff9500',
            a.description != null ? String(a.description) : '',
          ]
        );
        const row = await queryOne('SELECT * FROM finance_goals WHERE id = $1', [id]);
        return { goal: goalRow(row) };
      }
      case 'finance_update_goal': {
        const existing = await queryOne('SELECT id FROM finance_goals WHERE id = $1 AND user_id = $2', [a.goal_id, userId]);
        if (!existing) return { error: 'Goal not found' };
        const updates = [];
        const params = [];
        let i = 1;
        if (a.name !== undefined) { updates.push(`name = $${i++}`); params.push(a.name); }
        if (a.target_amount !== undefined) { updates.push(`target_amount = $${i++}`); params.push(Number(a.target_amount)); }
        if (a.current_amount !== undefined) {
          const cur = Math.max(0, Number(a.current_amount));
          updates.push(`current_amount = $${i++}`); params.push(cur);
        }
        if (a.target_date !== undefined) { updates.push(`target_date = $${i++}`); params.push(a.target_date); }
        if (a.emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(a.emoji); }
        if (a.color !== undefined) { updates.push(`color = $${i++}`); params.push(a.color); }
        if (a.description !== undefined) { updates.push(`description = $${i++}`); params.push(a.description); }
        if (a.status !== undefined) { updates.push(`status = $${i++}`); params.push(a.status); }
        if (!updates.length) return { error: 'Nothing to update' };
        updates.push('updated_at = NOW()');
        params.push(a.goal_id);
        await execute(`UPDATE finance_goals SET ${updates.join(', ')} WHERE id = $${i}`, params);
        const row = await queryOne('SELECT * FROM finance_goals WHERE id = $1', [a.goal_id]);
        return { goal: goalRow(row) };
      }
      case 'finance_goal_add_funds': {
        const goal = await queryOne('SELECT * FROM finance_goals WHERE id = $1 AND user_id = $2', [a.goal_id, userId]);
        if (!goal) return { error: 'Goal not found' };
        const amount = Math.max(0, Number(a.amount) || 0);
        if (!amount) return { error: 'Amount must be > 0' };
        const newCurrent = Math.min(Number(goal.target_amount), Number(goal.current_amount) + amount);
        const newStatus = newCurrent >= Number(goal.target_amount) ? 'completed' : goal.status;
        await execute('UPDATE finance_goals SET current_amount = $1, status = $2, updated_at = NOW() WHERE id = $3', [newCurrent, newStatus, a.goal_id]);
        const row = await queryOne('SELECT * FROM finance_goals WHERE id = $1', [a.goal_id]);
        return { goal: goalRow(row) };
      }
      case 'finance_delete_goal': {
        const r = await execute('DELETE FROM finance_goals WHERE id = $1 AND user_id = $2', [a.goal_id, userId]);
        if (r.rowCount === 0) return { error: 'Goal not found' };
        return { ok: true };
      }
      case 'finance_switch_tab': {
        const tab = String(a.tab || '');
        const valid = ['jars', 'transactions', 'debts', 'assets', 'goals', 'overview'];
        if (!valid.includes(tab)) return { error: 'Invalid tab' };
        return { ui_action: 'switch_tab', tab };
      }

      // ── Money Flow tools ────────────────────────────────────────────────────

      case 'moneyflow_list': {
        let sql = 'SELECT * FROM finance_money_flow WHERE user_id = $1';
        const params = [userId];
        let idx = 2;
        if (a.type && a.type !== 'all') { sql += ` AND type = $${idx++}`; params.push(a.type); }
        if (!a.include_completed) { sql += ` AND is_completed = 0`; }
        sql += ' ORDER BY expected_date ASC';
        const rows = await queryAll(sql, params);
        return {
          events: rows.map(r => ({
            id: r.id, type: r.type, name: r.name, amount: Number(r.amount),
            expectedDate: r.expected_date, recurrence: r.recurrence,
            source: r.source, category: r.category, jarId: r.jar_id,
            note: r.note, isConfirmed: Number(r.is_confirmed) === 1,
            isCompleted: Number(r.is_completed) === 1,
            emoji: r.emoji, color: r.color,
          })),
        };
      }

      case 'moneyflow_create': {
        const name = String(a.name || '').trim();
        if (!name) return { error: 'name is required' };
        if (!a.amount || Number(a.amount) <= 0) return { error: 'amount must be > 0' };
        if (!a.expected_date) return { error: 'expected_date is required (YYYY-MM-DD)' };
        const type = a.type === 'income' ? 'income' : 'expense';
        const id = uuidv4();
        const color = a.color || (type === 'income' ? '#34c759' : '#ff3b30');
        await execute(
          `INSERT INTO finance_money_flow (id, user_id, type, name, amount, expected_date, recurrence, source, category, jar_id, note, is_confirmed, emoji, color)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [id, userId, type, name, Number(a.amount), String(a.expected_date),
           a.recurrence || 'once', a.source || '', a.category || '',
           a.jar_id || null, a.note || '',
           a.is_confirmed !== false ? 1 : 0, a.emoji || '', color]
        );
        const row = await queryOne('SELECT * FROM finance_money_flow WHERE id = $1', [id]);
        return {
          event: {
            id: row.id, type: row.type, name: row.name, amount: Number(row.amount),
            expectedDate: row.expected_date, recurrence: row.recurrence,
            source: row.source, note: row.note, isConfirmed: Number(row.is_confirmed) === 1,
          },
          message: `Created ${type} event "${name}" for ${a.expected_date} — ${Number(a.amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}`,
        };
      }

      case 'moneyflow_update': {
        const existing = await queryOne('SELECT * FROM finance_money_flow WHERE id = $1 AND user_id = $2', [a.event_id, userId]);
        if (!existing) return { error: 'Money flow event not found' };
        const fields = [];
        const params = [];
        let idx = 1;
        const map = {
          type: a.type, name: a.name, amount: a.amount !== undefined ? Number(a.amount) : undefined,
          expected_date: a.expected_date, recurrence: a.recurrence, source: a.source,
          category: a.category, jar_id: a.jar_id !== undefined ? (a.jar_id || null) : undefined,
          note: a.note, is_confirmed: a.is_confirmed !== undefined ? (a.is_confirmed ? 1 : 0) : undefined,
          is_completed: a.is_completed !== undefined ? (a.is_completed ? 1 : 0) : undefined,
          emoji: a.emoji, color: a.color,
        };
        for (const [col, val] of Object.entries(map)) {
          if (val !== undefined) { fields.push(`${col} = $${idx++}`); params.push(val); }
        }
        if (!fields.length) return { error: 'Nothing to update' };
        fields.push('updated_at = NOW()');
        params.push(a.event_id, userId);
        await execute(`UPDATE finance_money_flow SET ${fields.join(', ')} WHERE id = $${idx++} AND user_id = $${idx}`, params);
        const row = await queryOne('SELECT * FROM finance_money_flow WHERE id = $1', [a.event_id]);
        return { event: { id: row.id, name: row.name, amount: Number(row.amount), expectedDate: row.expected_date }, message: 'Updated successfully.' };
      }

      case 'moneyflow_mark_done': {
        const existing = await queryOne('SELECT id FROM finance_money_flow WHERE id = $1 AND user_id = $2', [a.event_id, userId]);
        if (!existing) return { error: 'Money flow event not found' };
        const done = a.completed !== false;
        await execute('UPDATE finance_money_flow SET is_completed = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3', [done ? 1 : 0, a.event_id, userId]);
        return { ok: true, message: done ? 'Marked as completed ✓' : 'Marked as pending.' };
      }

      case 'moneyflow_delete': {
        const r = await execute('DELETE FROM finance_money_flow WHERE id = $1 AND user_id = $2', [a.event_id, userId]);
        if (r.rowCount === 0) return { error: 'Money flow event not found' };
        return { ok: true, message: 'Deleted.' };
      }

      case 'moneyflow_analyze': {
        const days = Math.min(365, Math.max(1, Number(a.days) || 30));
        const now = new Date(); now.setHours(0, 0, 0, 0);
        const horizon = new Date(now); horizon.setDate(now.getDate() + days);
        const ymd = (d) => {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          return `${y}-${m}-${day}`;
        };
        const todStr = ymd(now);
        const horStr = ymd(horizon);

        const [allEvents, settings, jars] = await Promise.all([
          queryAll('SELECT * FROM finance_money_flow WHERE user_id = $1 AND is_completed = 0 ORDER BY expected_date ASC', [userId]),
          queryOne('SELECT monthly_income FROM finance_settings WHERE user_id = $1', [userId]),
          queryAll('SELECT name, balance, percentage FROM finance_jars WHERE user_id = $1', [userId]),
        ]);

        const jarBalance = jars.reduce((s, j) => s + Number(j.balance), 0);
        const monthlyIncome = settings ? Number(settings.monthly_income) : 0;

        const inRange = allEvents.filter(e => e.expected_date >= todStr && e.expected_date <= horStr);
        const overdue = allEvents.filter(e => e.expected_date < todStr);

        const incomeTotal = inRange.filter(e => e.type === 'income').reduce((s, e) => s + Number(e.amount), 0);
        const expenseTotal = inRange.filter(e => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0);
        const projectedBalance = jarBalance + incomeTotal - expenseTotal;

        const lowJars = jars.filter(j => {
          const expected = monthlyIncome * Number(j.percentage) / 100;
          return expected > 0 && Number(j.balance) < expected * 0.2;
        });

        return {
          forecastDays: days,
          currentJarBalance: jarBalance,
          projectedBalance,
          incomeExpected: incomeTotal,
          expenseExpected: expenseTotal,
          netFlow: incomeTotal - expenseTotal,
          overdueCount: overdue.length,
          overdueTotal: overdue.filter(e => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0),
          upcomingEvents: inRange.length,
          lowBalanceJars: lowJars.map(j => ({ name: j.name, balance: Number(j.balance) })),
          riskLevel: projectedBalance < 0 ? 'CRITICAL' : projectedBalance < monthlyIncome * 0.1 ? 'WARNING' : 'OK',
          summary: projectedBalance < 0
            ? `⚠️ CRITICAL: Projected balance will be negative (${projectedBalance.toFixed(0)}) in ${days} days. Need ${Math.abs(projectedBalance).toFixed(0)} more.`
            : `Projected balance after ${days} days: $${projectedBalance.toFixed(0)}. Net flow: ${incomeTotal - expenseTotal >= 0 ? '+' : ''}$${(incomeTotal - expenseTotal).toFixed(0)}.`,
        };
      }

      default:
        return { error: `Unknown finance tool: ${name}` };
    }
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

module.exports = { getFinanceTools, executeFinanceTool, ensureDefaultJars };
