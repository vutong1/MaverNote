'use strict';

const DEFAULT_BASE_URL = 'https://sec.windcave.com';

function getConfig() {
  const username = process.env.WINDCAVE_USERNAME || '';
  const apiKey = process.env.WINDCAVE_API_KEY || process.env.WINDCAVE_PASSWORD || '';
  const baseUrl = String(process.env.WINDCAVE_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
  return { username, apiKey, baseUrl };
}

function isConfigured() {
  const cfg = getConfig();
  return Boolean(cfg.username && cfg.apiKey);
}

function authHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.username}:${cfg.apiKey}`, 'utf8').toString('base64')}`;
}

function findLink(body, rel) {
  return Array.isArray(body?.links) ? body.links.find(link => link.rel === rel)?.href || '' : '';
}

async function createHostedPaymentSession({ amount, currency, merchantReference, customerEmail, approvedUrl, declinedUrl, cancelledUrl, notificationUrl }) {
  const cfg = getConfig();
  if (!isConfigured()) throw new Error('Windcave is not configured');

  const payload = {
    type: 'purchase',
    amount,
    currency,
    merchantReference,
    methods: ['card'],
    customer: customerEmail ? { email: customerEmail } : undefined,
    callbackUrls: {
      approved: approvedUrl,
      declined: declinedUrl,
      cancelled: cancelledUrl,
    },
    notificationUrl,
  };

  const res = await fetch(`${cfg.baseUrl}/api/v1/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader(cfg),
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`Windcave create session ${res.status}: ${text}`);
  return {
    raw: body,
    sessionId: body.id,
    sessionUrl: findLink(body, 'self') || `${cfg.baseUrl}/api/v1/sessions/${body.id}`,
    hppUrl: findLink(body, 'hpp'),
  };
}

async function querySession(sessionId) {
  const cfg = getConfig();
  if (!isConfigured()) throw new Error('Windcave is not configured');
  const res = await fetch(`${cfg.baseUrl}/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
    headers: { Authorization: authHeader(cfg) },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`Windcave query session ${res.status}: ${text}`);
  return body;
}

function summarizeSession(session) {
  const tx = Array.isArray(session?.transactions) ? session.transactions[0] : null;
  const authorised = tx?.authorised === true || tx?.authorized === true;
  return {
    authorised,
    transactionId: tx?.id || tx?.transactionId || tx?.receiptId || '',
    state: session?.state || '',
    responseText: tx?.responseText || tx?.responseCode || '',
  };
}

module.exports = {
  isConfigured,
  createHostedPaymentSession,
  querySession,
  summarizeSession,
};
