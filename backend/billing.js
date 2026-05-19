'use strict';

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');
const windcave = require('./windcave');
const { sendEmailEvent } = require('./email-events');

const router = express.Router();

function appUrl(pathname) {
  return `${String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}${pathname}`;
}

function money(cents, currency) {
  return `${(Number(cents || 0) / 100).toFixed(2)} ${currency || 'USD'}`;
}

function addPeriod(interval) {
  const d = new Date();
  if (interval === 'year') d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d.toISOString();
}

function defaultPlans() {
  const currency = process.env.BILLING_CURRENCY || 'USD';
  return [
    { id: 'free', name: 'Free', description: 'For personal notes and small workspaces.', amount_cents: 0, currency, interval: 'month', workspace_limit: 1, storage_limit_bytes: 1073741824, features: ['1 workspace', '1 GB storage'], sort_order: 0 },
    { id: 'pro-monthly', name: 'Pro Monthly', description: 'For active teams and collaboration.', amount_cents: Number(process.env.BILLING_PRO_MONTHLY_CENTS || 1200), currency, interval: 'month', workspace_limit: 10, storage_limit_bytes: 10737418240, features: ['10 workspaces', '10 GB storage', 'Collaboration email automations'], sort_order: 1 },
    { id: 'pro-yearly', name: 'Pro Yearly', description: 'Annual Pro plan with better pricing.', amount_cents: Number(process.env.BILLING_PRO_YEARLY_CENTS || 12000), currency, interval: 'year', workspace_limit: 10, storage_limit_bytes: 10737418240, features: ['10 workspaces', '10 GB storage', 'Annual billing'], sort_order: 2 },
  ];
}

async function ensurePlans() {
  for (const plan of defaultPlans()) {
    await db.execute(
      `INSERT INTO billing_plans (id, name, description, amount_cents, currency, interval, workspace_limit, storage_limit_bytes, features, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT(id) DO NOTHING`,
      [plan.id, plan.name, plan.description, plan.amount_cents, plan.currency, plan.interval, plan.workspace_limit, plan.storage_limit_bytes, JSON.stringify(plan.features), plan.sort_order]
    );
  }
}

async function assertBillingAccess(userId, workspaceId) {
  const role = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId]);
  if (!role) {
    const err = new Error('Workspace not found');
    err.httpStatus = 404;
    throw err;
  }
  if (role.role !== 'owner' && role.role !== 'admin') {
    const err = new Error('Only workspace owner or admin can manage billing');
    err.httpStatus = 403;
    throw err;
  }
  return role.role;
}

async function billingOwnerEmail(workspaceId) {
  return db.queryOne(
    `SELECT u.email, u.email_notify
     FROM workspace_members wm INNER JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1 AND wm.role = 'owner'
     ORDER BY wm.joined_at ASC LIMIT 1`,
    [workspaceId]
  );
}

async function sendBillingEmail(eventKey, workspaceId, data) {
  const owner = await billingOwnerEmail(workspaceId);
  const to = owner?.email_notify || owner?.email;
  if (!to) return false;
  return sendEmailEvent(eventKey, {
    to,
    template: 'billingNotice',
    data: { ...data, actionUrl: appUrl('/billing') },
  });
}

async function activateSubscription(payment, sessionSummary, rawSession) {
  const plan = await db.queryOne('SELECT * FROM billing_plans WHERE id = $1', [payment.plan_id]);
  if (!plan) throw new Error('Plan not found');
  let sub = await db.queryOne('SELECT * FROM billing_subscriptions WHERE workspace_id = $1', [payment.workspace_id]);
  const now = new Date().toISOString();
  if (!sub) {
    const id = uuidv4();
    await db.execute(
      `INSERT INTO billing_subscriptions (id, workspace_id, plan_id, status, current_period_start, current_period_end, created_by)
       VALUES ($1,$2,$3,'active',$4,$5,$6)`,
      [id, payment.workspace_id, plan.id, now, addPeriod(plan.interval), payment.user_id]
    );
    sub = await db.queryOne('SELECT * FROM billing_subscriptions WHERE id = $1', [id]);
  } else {
    await db.execute(
      `UPDATE billing_subscriptions SET plan_id = $1, status = 'active', current_period_start = $2, current_period_end = $3,
       cancel_at_period_end = 0, updated_at = NOW() WHERE id = $4`,
      [plan.id, now, addPeriod(plan.interval), sub.id]
    );
  }
  await db.execute(
    `UPDATE billing_payments SET status = 'paid', subscription_id = $1, windcave_transaction_id = $2, raw_response = $3, updated_at = NOW()
     WHERE id = $4`,
    [sub.id, sessionSummary.transactionId || '', JSON.stringify(rawSession || {}), payment.id]
  );
  await sendBillingEmail('billing.payment_succeeded', payment.workspace_id, {
    title: 'Payment successful',
    message: 'Your MaverNote subscription is now active.',
    amount: money(payment.amount_cents, payment.currency),
    planName: plan.name,
  });
  await sendBillingEmail('billing.plan_changed', payment.workspace_id, {
    title: 'Subscription plan updated',
    message: `Your workspace is now on ${plan.name}.`,
    planName: plan.name,
  });
}

async function markPaymentFailed(payment, rawSession) {
  await db.execute(
    `UPDATE billing_payments SET status = 'failed', raw_response = $1, updated_at = NOW() WHERE id = $2`,
    [JSON.stringify(rawSession || {}), payment.id]
  );
  const plan = await db.queryOne('SELECT name FROM billing_plans WHERE id = $1', [payment.plan_id]);
  await sendBillingEmail('billing.payment_failed', payment.workspace_id, {
    title: 'Payment failed',
    message: 'Windcave did not authorise this payment. Please try again or use another card.',
    amount: money(payment.amount_cents, payment.currency),
    planName: plan?.name || '',
  });
}

async function finalizeWindcaveSession(sessionId) {
  const payment = await db.queryOne('SELECT * FROM billing_payments WHERE windcave_session_id = $1', [sessionId]);
  if (!payment) return null;
  if (payment.status === 'paid') return payment;
  const session = await windcave.querySession(sessionId);
  const summary = windcave.summarizeSession(session);
  if (summary.authorised) await activateSubscription(payment, summary, session);
  else await markPaymentFailed(payment, session);
  return db.queryOne('SELECT * FROM billing_payments WHERE id = $1', [payment.id]);
}

function attachBillingRoutes(app, requireAuth) {
  app.use('/api/billing', router);

  router.get('/plans', requireAuth, async (_req, res) => {
    try {
      await ensurePlans();
      const plans = await db.queryAll('SELECT * FROM billing_plans WHERE active = 1 ORDER BY sort_order, amount_cents');
      res.json({ plans });
    } catch (err) { console.error('GET /api/billing/plans', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  router.get('/subscription', requireAuth, async (req, res) => {
    try {
      const workspaceId = String(req.query.workspace_id || '');
      await assertBillingAccess(req.user.id, workspaceId);
      await ensurePlans();
      const subscription = await db.queryOne(
        `SELECT bs.*, bp.name AS plan_name, bp.amount_cents, bp.currency, bp.interval
         FROM billing_subscriptions bs INNER JOIN billing_plans bp ON bp.id = bs.plan_id
         WHERE bs.workspace_id = $1`,
        [workspaceId]
      );
      const payments = await db.queryAll('SELECT * FROM billing_payments WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 20', [workspaceId]);
      res.json({ subscription, payments, windcaveConfigured: windcave.isConfigured() });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('GET /api/billing/subscription', err); res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/checkout', requireAuth, async (req, res) => {
    try {
      const { workspace_id: workspaceId, plan_id: planId } = req.body || {};
      await assertBillingAccess(req.user.id, workspaceId);
      await ensurePlans();
      const plan = await db.queryOne('SELECT * FROM billing_plans WHERE id = $1 AND active = 1', [planId]);
      if (!plan) return res.status(404).json({ error: 'Plan not found' });
      if (plan.amount_cents <= 0) {
        const subId = uuidv4();
        await db.execute(
          `INSERT INTO billing_subscriptions (id, workspace_id, plan_id, status, current_period_start, current_period_end, created_by)
           VALUES ($1,$2,$3,'trialing',NOW(),NOW() + INTERVAL '14 days',$4)
           ON CONFLICT(workspace_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = 'trialing', current_period_start = NOW(), current_period_end = NOW() + INTERVAL '14 days', updated_at = NOW()`,
          [subId, workspaceId, plan.id, req.user.id]
        );
        await sendBillingEmail('billing.trial_started', workspaceId, {
          title: 'Trial started',
          message: 'Your MaverNote trial is active.',
          planName: plan.name,
        });
        return res.json({ checkout_url: appUrl('/billing'), free: true });
      }
      if (!windcave.isConfigured()) return res.status(503).json({ error: 'Windcave is not configured' });
      const reference = `mav-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const paymentId = uuidv4();
      const amount = (Number(plan.amount_cents) / 100).toFixed(2);
      const returnBase = appUrl('/billing/return');
      const session = await windcave.createHostedPaymentSession({
        amount,
        currency: plan.currency,
        merchantReference: reference,
        customerEmail: req.user.email,
        approvedUrl: `${returnBase}?status=approved`,
        declinedUrl: `${returnBase}?status=declined`,
        cancelledUrl: `${returnBase}?status=cancelled`,
        notificationUrl: appUrl('/api/billing/windcave/notify'),
      });
      await db.execute(
        `INSERT INTO billing_payments (id, workspace_id, user_id, plan_id, amount_cents, currency, status, merchant_reference, windcave_session_id, windcave_session_url, windcave_hpp_url, raw_response)
         VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10,$11)`,
        [paymentId, workspaceId, req.user.id, plan.id, plan.amount_cents, plan.currency, reference, session.sessionId, session.sessionUrl, session.hppUrl, JSON.stringify(session.raw || {})]
      );
      res.json({ checkout_url: session.hppUrl, session_id: session.sessionId });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/billing/checkout', err); res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  router.post('/finalize', requireAuth, async (req, res) => {
    try {
      const { session_id: sessionId } = req.body || {};
      if (!sessionId) return res.status(400).json({ error: 'session_id is required' });
      const payment = await finalizeWindcaveSession(sessionId);
      if (!payment) return res.status(404).json({ error: 'Payment not found' });
      res.json({ payment });
    } catch (err) { console.error('POST /api/billing/finalize', err); res.status(500).json({ error: err.message || 'Internal server error' }); }
  });

  router.post('/cancel', requireAuth, async (req, res) => {
    try {
      const { workspace_id: workspaceId } = req.body || {};
      await assertBillingAccess(req.user.id, workspaceId);
      const sub = await db.queryOne('SELECT bs.*, bp.name AS plan_name FROM billing_subscriptions bs INNER JOIN billing_plans bp ON bp.id = bs.plan_id WHERE bs.workspace_id = $1', [workspaceId]);
      if (!sub) return res.status(404).json({ error: 'Subscription not found' });
      await db.execute("UPDATE billing_subscriptions SET status = 'cancelled', cancel_at_period_end = 1, updated_at = NOW() WHERE id = $1", [sub.id]);
      await sendBillingEmail('billing.subscription_cancelled', workspaceId, {
        title: 'Subscription cancelled',
        message: 'Your MaverNote subscription was cancelled.',
        planName: sub.plan_name,
      });
      res.json({ success: true });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/billing/cancel', err); res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/windcave/notify', async (req, res) => {
    try {
      const sessionId = req.query.sessionId || req.body?.sessionId || req.body?.id;
      if (sessionId) await finalizeWindcaveSession(String(sessionId));
      res.json({ ok: true });
    } catch (err) { console.error('POST /api/billing/windcave/notify', err); res.status(500).json({ error: 'Internal server error' }); }
  });
}

module.exports = { attachBillingRoutes };
