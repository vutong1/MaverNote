'use strict';

/**
 * Email Service — SOLID, provider-agnostic transactional email
 *
 * Architecture:
 *   ┌─────────────────────────────────────────────────────────┐
 *   │                     sendEmail()                         │  ← Public API
 *   └─────────────────────┬───────────────────────────────────┘
 *                         │ loads settings → builds provider
 *                         ▼
 *   ┌─────────────────────────────────────────┐
 *   │          EmailProvider (interface)      │
 *   │  .send({ to, subject, text, html })     │
 *   └───────────┬─────────────────────────────┘
 *               │
 *   ┌───────────┴──────────────────────┐
 *   │ MailtrapProvider  │  SMTPProvider │
 *   │  (HTTP API)       │ (nodemailer)  │
 *   └───────────────────┴───────────────┘
 *
 * All config is stored in the app_settings table (admin-configurable via
 * the /notifications page). Env vars act as default fallbacks.
 *
 * Settings keys:
 *   email_enabled       '1' | '0'
 *   email_provider      'mailtrap' | 'smtp'
 *   email_from_name     Display name
 *   email_from_address  From email address
 *   mailtrap_token      Mailtrap Sending API token
 *   smtp_host / smtp_port / smtp_user / smtp_pass
 */

const nodemailer = require('nodemailer');
const { queryAll, execute } = require('./database');

// ─── HTML helpers ─────────────────────────────────────────────────────────────

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function baseHtml(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
    <div style="background:linear-gradient(135deg,#6366f1 0%,#8b5cf6 100%);padding:28px 32px">
      <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;letter-spacing:-.3px">MaverNote</h1>
      <p style="margin:4px 0 0;color:rgba(255,255,255,.75);font-size:13px">${esc(title)}</p>
    </div>
    <div style="padding:32px">
      ${body}
    </div>
    <div style="padding:16px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:11px;color:#9ca3af;text-align:center">
      MaverNote &middot; Automated notification &middot; Do not reply to this email
    </div>
  </div>
</body>
</html>`;
}

const BTN = 'display:inline-block;background:#6366f1;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px';
const TAG = (color) => `display:inline-block;background:${color};color:#fff;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:600;letter-spacing:.3px`;

// ─── Email templates ──────────────────────────────────────────────────────────

const TEMPLATES = {
  /**
   * Forgot-password reset link
   */
  passwordReset({ userName, resetUrl, expiryHours = 1 }) {
    return {
      subject: 'Reset your MaverNote password',
      text: `Hi ${userName},\n\nClick below to reset your MaverNote password (expires in ${expiryHours} hour):\n${resetUrl}\n\nIf you didn't request this, ignore this email.`,
      html: baseHtml('Reset Your Password', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">Reset your password</p>
        <p style="color:#6b7280;margin:0 0 20px">Hi <strong>${esc(userName)}</strong>, we received a request to reset your MaverNote password.</p>
        <p style="text-align:center;margin:0 0 24px">
          <a href="${resetUrl}" style="${BTN}">Reset Password</a>
        </p>
        <p style="font-size:12px;color:#9ca3af;margin:0 0 8px">This link expires in <strong>${expiryHours} hour</strong>. If you didn't request a reset, no action is needed.</p>
        <p style="font-size:11px;color:#d1d5db;word-break:break-all">${esc(resetUrl)}</p>
      `),
      category: 'Password Reset',
    };
  },

  /**
   * Workspace invite (member / viewer / admin)
   */
  workspaceInvite({ inviterName, workspaceName, role, acceptUrl, expiryDays = 14 }) {
    const roleLabel = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }[role] || esc(role);
    return {
      subject: `${inviterName || 'Someone'} invited you to "${workspaceName}" on MaverNote`,
      text: `${inviterName || 'A team member'} invited you to join workspace "${workspaceName}" as ${roleLabel}.\n\nAccept: ${acceptUrl}\n\nExpires in ${expiryDays} days.`,
      html: baseHtml('Workspace Invitation', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">You've been invited!</p>
        <p style="color:#6b7280;margin:0 0 16px"><strong>${esc(inviterName || 'A team member')}</strong> invited you to collaborate on</p>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:16px;margin:0 0 20px;text-align:center">
          <p style="font-size:18px;font-weight:700;color:#111827;margin:0 0 6px">${esc(workspaceName)}</p>
          <span style="${TAG('#6366f1')}">${esc(roleLabel)}</span>
        </div>
        <p style="text-align:center;margin:0 0 20px">
          <a href="${acceptUrl}" style="${BTN}">Accept Invitation</a>
        </p>
        <p style="font-size:12px;color:#9ca3af;margin:0 0 4px">Expires in <strong>${expiryDays} days</strong>. Sign in with the invited email address to accept.</p>
        <p style="font-size:11px;color:#d1d5db;word-break:break-all">${esc(acceptUrl)}</p>
      `),
      category: 'Workspace Invite',
    };
  },

  /**
   * Account approved by admin
   */
  accountApproved({ userName, loginUrl }) {
    const url = loginUrl || `${process.env.FRONTEND_URL || 'http://localhost:3000'}/login`;
    return {
      subject: 'Your MaverNote account is approved — welcome!',
      text: `Hi ${userName},\n\nYour MaverNote account has been approved. You can now sign in.\n\n${url}`,
      html: baseHtml('Account Approved', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">You're approved! 🎉</p>
        <p style="color:#6b7280;margin:0 0 20px">Hi <strong>${esc(userName)}</strong>, an administrator has approved your MaverNote account. Welcome aboard!</p>
        <p style="text-align:center;margin:0 0 16px">
          <a href="${url}" style="${BTN}">Sign In Now</a>
        </p>
      `),
      category: 'Account',
    };
  },

  /**
   * Notify admin(s) that a new user is pending approval
   */
  newUserPendingAdmin({ userName, userEmail, adminUrl }) {
    const url = adminUrl || `${process.env.FRONTEND_URL || 'http://localhost:3000'}/admin`;
    return {
      subject: `New user pending approval: ${userEmail}`,
      text: `A new user registered and is awaiting your approval.\n\nName: ${userName}\nEmail: ${userEmail}\n\nReview at: ${url}`,
      html: baseHtml('New User Pending Approval', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">New Registration</p>
        <p style="color:#6b7280;margin:0 0 16px">A new user signed up and needs your approval:</p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 20px">
          <tr>
            <td style="padding:8px 0;color:#9ca3af;font-size:13px;width:70px">Name</td>
            <td style="padding:8px 0;font-weight:600;color:#111827;font-size:13px">${esc(userName)}</td>
          </tr>
          <tr style="border-top:1px solid #f3f4f6">
            <td style="padding:8px 0;color:#9ca3af;font-size:13px">Email</td>
            <td style="padding:8px 0;font-weight:600;color:#111827;font-size:13px">${esc(userEmail)}</td>
          </tr>
        </table>
        <p style="text-align:center;margin:0 0 16px">
          <a href="${url}" style="${BTN}">Review in Admin Panel</a>
        </p>
      `),
      category: 'Admin',
    };
  },

  /**
   * Task reminder email (fired by cron scheduler)
   */
  taskReminder({ taskTitle, workspaceName, deadline, reminderNote }) {
    const appUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const deadlineHtml = deadline
      ? `<p style="font-size:13px;color:#ef4444;font-weight:600;margin:4px 0 0">⏰ Deadline: ${esc(deadline)}</p>`
      : '';
    const noteHtml = reminderNote
      ? `<p style="font-size:12px;color:#6b7280;margin:4px 0 0;font-style:italic">${esc(reminderNote)}</p>`
      : '';
    return {
      subject: `Reminder: "${taskTitle}"${deadline ? ` — due ${deadline}` : ''}`,
      text: `Task reminder: "${taskTitle}"${workspaceName ? ` (${workspaceName})` : ''}${deadline ? `\nDeadline: ${deadline}` : ''}\n\nOpen MaverNote: ${appUrl}`,
      html: baseHtml('Task Reminder', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">Task Reminder</p>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-left:4px solid #6366f1;border-radius:8px;padding:16px;margin:0 0 20px">
          <p style="font-size:15px;font-weight:600;color:#111827;margin:0 0 4px">${esc(taskTitle)}</p>
          ${workspaceName ? `<p style="font-size:12px;color:#9ca3af;margin:0 0 2px">Workspace: ${esc(workspaceName)}</p>` : ''}
          ${deadlineHtml}
          ${noteHtml}
        </div>
        <p style="text-align:center;margin:0 0 16px">
          <a href="${appUrl}" style="${BTN}">Open MaverNote</a>
        </p>
      `),
      category: 'Reminder',
    };
  },

  /**
   * Test email (sent by admin to verify configuration)
   */
  testEmail({ recipientEmail }) {
    return {
      subject: 'MaverNote Email Integration — Test Successful',
      text: `This is a test email from MaverNote. Your email integration is working correctly!\n\nSent to: ${recipientEmail}`,
      html: baseHtml('Email Test', `
        <p style="font-size:16px;font-weight:700;color:#111827;margin:0 0 8px">It works! ✓</p>
        <p style="color:#6b7280;margin:0 0 16px">Your MaverNote email integration is configured and working correctly.</p>
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:14px;margin:0 0 16px">
          <p style="margin:0;color:#166534;font-size:13px">✓ Email delivered to <strong>${esc(recipientEmail)}</strong></p>
        </div>
      `),
      category: 'Test',
    };
  },
};

// ─── Provider implementations ─────────────────────────────────────────────────

class MailtrapProvider {
  constructor({ token, fromEmail, fromName }) {
    this._token = token;
    this.fromEmail = fromEmail || 'hello@demomailtrap.co';
    this.fromName = fromName || 'MaverNote';
  }

  async send({ to, subject, text, html, category }) {
    const toList = Array.isArray(to) ? to : [to];
    const body = JSON.stringify({
      from: { email: this.fromEmail, name: this.fromName },
      to: toList.map((e) => ({ email: String(e) })),
      subject,
      text,
      html,
      category: category || 'Transactional',
    });

    const res = await fetch('https://send.api.mailtrap.io/api/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this._token}`,
      },
      body,
    });

    if (!res.ok) {
      const msg = await res.text().catch(() => `HTTP ${res.status}`);
      throw new Error(`Mailtrap API ${res.status}: ${msg}`);
    }
  }
}

class SMTPProvider {
  constructor({ host, port, user, pass, fromEmail, fromName }) {
    const portNum = parseInt(String(port || '587'), 10);
    this._transport = nodemailer.createTransport({
      host,
      port: portNum,
      secure: portNum === 465,
      auth: { user, pass },
    });
    this.fromEmail = fromEmail || user;
    this.fromName = fromName || 'MaverNote';
  }

  async send({ to, subject, text, html }) {
    const toStr = Array.isArray(to) ? to.join(', ') : to;
    await this._transport.sendMail({
      from: `"${this.fromName}" <${this.fromEmail}>`,
      to: toStr,
      subject,
      text,
      html,
    });
  }
}

// ─── Settings loader & factory ────────────────────────────────────────────────

const SETTINGS_KEYS = [
  'email_enabled', 'email_provider', 'email_from_name', 'email_from_address',
  'mailtrap_token', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass',
];

async function loadEmailSettings() {
  try {
    const rows = await queryAll(
      'SELECT key, value FROM app_settings WHERE key = ANY($1)',
      [SETTINGS_KEYS]
    );
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return {
      enabled: m.email_enabled === '1',
      provider: m.email_provider || 'mailtrap',
      fromName: m.email_from_name || 'MaverNote',
      fromAddress: m.email_from_address || 'hello@demomailtrap.co',
      mailtrapToken: m.mailtrap_token || process.env.MAILTRAP_TOKEN || '',
      smtpHost: m.smtp_host || process.env.SMTP_HOST || '',
      smtpPort: m.smtp_port || process.env.SMTP_PORT || '587',
      smtpUser: m.smtp_user || process.env.SMTP_USER || '',
      smtpPass: m.smtp_pass || process.env.SMTP_PASS || '',
    };
  } catch (e) {
    console.error('[email] loadEmailSettings error:', e.message);
    return {
      enabled: false, provider: 'mailtrap', fromName: 'MaverNote',
      fromAddress: 'hello@demomailtrap.co', mailtrapToken: '',
      smtpHost: '', smtpPort: '587', smtpUser: '', smtpPass: '',
    };
  }
}

function buildProvider(settings) {
  if (!settings.enabled) return null;

  if (settings.provider === 'mailtrap') {
    if (!settings.mailtrapToken) {
      console.warn('[email] Mailtrap selected but no token configured');
      return null;
    }
    return new MailtrapProvider({
      token: settings.mailtrapToken,
      fromEmail: settings.fromAddress,
      fromName: settings.fromName,
    });
  }

  if (settings.provider === 'smtp') {
    if (!settings.smtpHost || !settings.smtpUser || !settings.smtpPass) {
      console.warn('[email] SMTP selected but config is incomplete (need host, user, pass)');
      return null;
    }
    return new SMTPProvider({
      host: settings.smtpHost, port: settings.smtpPort,
      user: settings.smtpUser, pass: settings.smtpPass,
      fromEmail: settings.fromAddress, fromName: settings.fromName,
    });
  }

  return null;
}

// ─── Save settings ────────────────────────────────────────────────────────────

const SETTINGS_COERCE = {
  email_enabled:      (v) => (v ? '1' : '0'),
  email_provider:     (v) => (['mailtrap', 'smtp'].includes(String(v)) ? String(v) : null),
  email_from_name:    (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : null),
  email_from_address: (v) => (typeof v === 'string' ? v.trim().toLowerCase().slice(0, 320) : null),
  mailtrap_token:     (v) => (typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, 500) : null),
  smtp_host:          (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : null),
  smtp_port:          (v) => { const n = parseInt(String(v), 10); return n > 0 && n < 65536 ? String(n) : null; },
  smtp_user:          (v) => (typeof v === 'string' ? v.trim().slice(0, 500) : null),
  smtp_pass:          (v) => (typeof v === 'string' && v.length > 0 ? v.slice(0, 500) : null),
};

/**
 * Persist email settings into app_settings table.
 * Only keys present in `updates` are written; unknown keys are ignored.
 */
async function saveEmailSettings(updates) {
  for (const [field, coerce] of Object.entries(SETTINGS_COERCE)) {
    if (!(field in updates)) continue;
    const val = coerce(updates[field]);
    if (val === null) continue;
    await execute(
      'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
      [field, val]
    );
  }
}

// ─── Public sendEmail ─────────────────────────────────────────────────────────

/**
 * Send a transactional email using the active provider.
 *
 * @param {object} opts
 * @param {string|string[]} opts.to        Recipient email(s)
 * @param {string}          opts.template  Template key (see TEMPLATES)
 * @param {object}          opts.data      Template data object
 * @returns {Promise<boolean>}             true on success, false on disabled/error
 */
async function sendEmail({ to, template, data }) {
  let settings;
  try {
    settings = await loadEmailSettings();
  } catch (e) {
    console.error('[email] Failed to load settings:', e.message);
    return false;
  }

  const provider = buildProvider(settings);
  if (!provider) {
    if (!settings.enabled) {
      const toStr = Array.isArray(to) ? to.join(', ') : to;
      console.log(`[email][disabled] Skipping "${template}" → ${toStr}`);
    }
    return false;
  }

  const tmplFn = TEMPLATES[template];
  if (!tmplFn) {
    console.error(`[email] Unknown template: "${template}"`);
    return false;
  }

  const { subject, text, html, category } = tmplFn(data);
  const toStr = Array.isArray(to) ? to.join(', ') : to;
  try {
    await provider.send({ to, subject, text, html, category });
    console.log(`[email] ✓ "${template}" → ${toStr}`);
    return true;
  } catch (e) {
    console.error(`[email] ✗ "${template}" → ${toStr}:`, e.message);
    return false;
  }
}

module.exports = { sendEmail, loadEmailSettings, saveEmailSettings, TEMPLATES };
