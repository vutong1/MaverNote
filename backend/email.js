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
 *   mailtrap_token      Mailtrap API token
 *   mailtrap_use_sandbox '1' | '0'
 *   mailtrap_inbox_id   Sandbox inbox ID, required when sandbox is enabled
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

/**
 * Brand tokens — mirror the app's light-theme CSS variables in
 * frontend/src/app/globals.css so email matches the product.
 * Email clients strip <style> and CSS vars, so these are inlined literals;
 * keep them in sync with globals.css by hand.
 */
const C = {
  primary: '#007aff',       // --primary
  primaryDark: '#0062cc',   // darker stop for the header gradient
  bg: '#f5f5f7',            // --background
  card: '#ffffff',          // --card-bg-solid
  text: '#1d1d1f',          // --text-primary
  textSecondary: '#86868b', // --text-secondary
  textTertiary: '#aeaeb2',  // --text-tertiary
  border: '#e5e5e7',        // --border-color, flattened (email has no alpha blending)
  surface: '#fafafa',       // subtle fill for callout blocks
  danger: '#ff3b30',        // --danger
  success: '#34c759',       // --success
  warning: '#ff9f0a',       // --warning
};

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,'Helvetica Neue',sans-serif";

function baseHtml(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:${C.bg};font-family:${FONT};-webkit-font-smoothing:antialiased">
  <div style="max-width:560px;margin:0 auto;background:${C.card};border:1px solid ${C.border};border-radius:18px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.06)">
    <div style="background:linear-gradient(135deg,${C.primary} 0%,${C.primaryDark} 100%);padding:28px 32px">
      <h1 style="margin:0;color:#fff;font-size:21px;font-weight:600;letter-spacing:-.4px">MaverNote</h1>
      <p style="margin:5px 0 0;color:rgba(255,255,255,.82);font-size:13px;letter-spacing:-.1px">${esc(title)}</p>
    </div>
    <div style="padding:32px">
      ${body}
    </div>
    <div style="padding:18px 32px;background:${C.bg};border-top:1px solid ${C.border};font-size:11px;color:${C.textTertiary};text-align:center;letter-spacing:-.05px">
      MaverNote &middot; Automated notification &middot; Do not reply to this email
    </div>
  </div>
</body>
</html>`;
}

const BTN = `display:inline-block;background:${C.primary};color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px;letter-spacing:-.2px`;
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
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">Reset your password</p>
        <p style="color:${C.textSecondary};margin:0 0 20px">Hi <strong>${esc(userName)}</strong>, we received a request to reset your MaverNote password.</p>
        <p style="text-align:center;margin:0 0 24px">
          <a href="${resetUrl}" style="${BTN}">Reset Password</a>
        </p>
        <p style="font-size:12px;color:${C.textTertiary};margin:0 0 8px">This link expires in <strong>${expiryHours} hour</strong>. If you didn't request a reset, no action is needed.</p>
        <p style="font-size:11px;color:${C.textTertiary};word-break:break-all">${esc(resetUrl)}</p>
      `),
      category: 'Password Reset',
    };
  },

  /**
   * Workspace invite (member / viewer / admin)
   */
  workspaceInvite({ inviterName, workspaceName, role, acceptUrl, expiryDays = 14 }) {
    const roleLabel = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }[role] || esc(role);
    const expiryText = expiryDays ? `\n\nExpires in ${expiryDays} days.` : '';
    const expiryHtml = expiryDays
      ? `<p style="font-size:12px;color:${C.textTertiary};margin:0 0 4px">Expires in <strong>${expiryDays} days</strong>. Sign in with the invited email address to accept.</p>`
      : `<p style="font-size:12px;color:${C.textTertiary};margin:0 0 4px">You now have access to this workspace.</p>`;
    return {
      subject: `${inviterName || 'Someone'} invited you to "${workspaceName}" on MaverNote`,
      text: `${inviterName || 'A team member'} invited you to join workspace "${workspaceName}" as ${roleLabel}.\n\nOpen: ${acceptUrl}${expiryText}`,
      html: baseHtml('Workspace Invitation', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">You've been invited!</p>
        <p style="color:${C.textSecondary};margin:0 0 16px"><strong>${esc(inviterName || 'A team member')}</strong> invited you to collaborate on</p>
        <div style="background:${C.surface};border:1px solid ${C.border};border-radius:10px;padding:16px;margin:0 0 20px;text-align:center">
          <p style="font-size:18px;font-weight:700;color:${C.text};margin:0 0 6px">${esc(workspaceName)}</p>
          <span style="${TAG(C.primary)}">${esc(roleLabel)}</span>
        </div>
        <p style="text-align:center;margin:0 0 20px">
          <a href="${acceptUrl}" style="${BTN}">Accept Invitation</a>
        </p>
        ${expiryHtml}
        <p style="font-size:11px;color:${C.textTertiary};word-break:break-all">${esc(acceptUrl)}</p>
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
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">You're approved! 🎉</p>
        <p style="color:${C.textSecondary};margin:0 0 20px">Hi <strong>${esc(userName)}</strong>, an administrator has approved your MaverNote account. Welcome aboard!</p>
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
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">New Registration</p>
        <p style="color:${C.textSecondary};margin:0 0 16px">A new user signed up and needs your approval:</p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 20px">
          <tr>
            <td style="padding:8px 0;color:${C.textTertiary};font-size:13px;width:70px">Name</td>
            <td style="padding:8px 0;font-weight:600;color:${C.text};font-size:13px">${esc(userName)}</td>
          </tr>
          <tr style="border-top:1px solid ${C.bg}">
            <td style="padding:8px 0;color:${C.textTertiary};font-size:13px">Email</td>
            <td style="padding:8px 0;font-weight:600;color:${C.text};font-size:13px">${esc(userEmail)}</td>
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
      ? `<p style="font-size:13px;color:${C.danger};font-weight:600;margin:4px 0 0">⏰ Deadline: ${esc(deadline)}</p>`
      : '';
    const noteHtml = reminderNote
      ? `<p style="font-size:12px;color:${C.textSecondary};margin:4px 0 0;font-style:italic">${esc(reminderNote)}</p>`
      : '';
    return {
      subject: `Reminder: "${taskTitle}"${deadline ? ` — due ${deadline}` : ''}`,
      text: `Task reminder: "${taskTitle}"${workspaceName ? ` (${workspaceName})` : ''}${deadline ? `\nDeadline: ${deadline}` : ''}\n\nOpen MaverNote: ${appUrl}`,
      html: baseHtml('Task Reminder', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">Task Reminder</p>
        <div style="background:${C.surface};border:1px solid ${C.border};border-left:4px solid ${C.primary};border-radius:8px;padding:16px;margin:0 0 20px">
          <p style="font-size:15px;font-weight:600;color:${C.text};margin:0 0 4px">${esc(taskTitle)}</p>
          ${workspaceName ? `<p style="font-size:12px;color:${C.textTertiary};margin:0 0 2px">Workspace: ${esc(workspaceName)}</p>` : ''}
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
   * Deadline emails — sent automatically 3 days / 1 day / 6 hours before the due
   * time, once when the deadline is reached ('due'), and once 24 hours after
   * ('overdue'). `daysLeft` is kept for backwards compatibility.
   */
  taskDeadlineApproaching({ taskTitle, workspaceName, deadline, daysLeft, tier }) {
    const appUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const key = tier || (daysLeft === 1 ? '1d' : '3d');
    const TIER_COPY = {
      '3d':    { color: C.warning,  label: '⏳ Due in 3 Days',  subjectTag: 'due in 3 days',  timeLine: 'Time left: 3 days',  heading: 'Deadline Approaching' },
      '1d':    { color: '#ff6b30',  label: '⚡ Due Tomorrow',   subjectTag: 'due TOMORROW',   timeLine: 'Time left: 1 day',   heading: 'Deadline Approaching' },
      '6h':    { color: C.danger,   label: '🔥 Due in 6 Hours', subjectTag: 'due in 6 HOURS', timeLine: 'Time left: 6 hours', heading: 'Deadline Approaching' },
      due:     { color: C.danger,   label: '🚨 Due Now',        subjectTag: 'DUE NOW',        timeLine: 'The deadline has been reached.', heading: 'Deadline Reached' },
      overdue: { color: C.danger,   label: '❗ Overdue',        subjectTag: 'OVERDUE',        timeLine: 'This task is past its deadline.', heading: 'Task Overdue' },
    };
    const copy = TIER_COPY[key] || TIER_COPY['3d'];
    const urgentColor = copy.color;
    const urgentLabel = copy.label;
    return {
      subject: `"${taskTitle}" is ${copy.subjectTag}${deadline ? ` (${deadline})` : ''}`,
      text: `Deadline reminder: "${taskTitle}"${workspaceName ? ` (${workspaceName})` : ''}\nDeadline: ${deadline}\n${copy.timeLine}\n\nOpen MaverNote: ${appUrl}`,
      html: baseHtml(copy.heading, `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">${copy.heading}</p>
        <div style="background:${C.surface};border:1px solid ${C.border};border-left:4px solid ${urgentColor};border-radius:8px;padding:16px;margin:0 0 20px">
          <p style="font-size:15px;font-weight:600;color:${C.text};margin:0 0 6px">${esc(taskTitle)}</p>
          ${workspaceName ? `<p style="font-size:12px;color:${C.textTertiary};margin:0 0 4px">Workspace: ${esc(workspaceName)}</p>` : ''}
          <span style="${TAG(urgentColor)}">${urgentLabel}</span>
          ${deadline ? `<p style="font-size:13px;color:${urgentColor};font-weight:600;margin:8px 0 0">📅 ${esc(deadline)}</p>` : ''}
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
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">It works! ✓</p>
        <p style="color:${C.textSecondary};margin:0 0 16px">Your MaverNote email integration is configured and working correctly.</p>
        <div style="background:#f2fbf5;border:1px solid #c6efd4;border-radius:8px;padding:14px;margin:0 0 16px">
          <p style="margin:0;color:#1c7a43;font-size:13px">✓ Email delivered to <strong>${esc(recipientEmail)}</strong></p>
        </div>
      `),
      category: 'Test',
    };
  },

  collaborationInvite({ inviterName, targetName, targetType, role, openUrl }) {
    const typeLabel = targetType || 'item';
    const roleLabel = role ? String(role) : 'member';
    return {
      subject: `${inviterName || 'Someone'} invited you to collaborate on "${targetName}"`,
      text: `${inviterName || 'A team member'} invited you to collaborate on ${typeLabel} "${targetName}" as ${roleLabel}.\n\nOpen: ${openUrl}`,
      html: baseHtml('Collaboration Invitation', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">You've been invited to collaborate</p>
        <p style="color:${C.textSecondary};margin:0 0 16px"><strong>${esc(inviterName || 'A team member')}</strong> invited you to this ${esc(typeLabel)}:</p>
        <div style="background:${C.surface};border:1px solid ${C.border};border-radius:10px;padding:16px;margin:0 0 20px;text-align:center">
          <p style="font-size:18px;font-weight:700;color:${C.text};margin:0 0 6px">${esc(targetName)}</p>
          <span style="${TAG('#0ea5e9')}">${esc(roleLabel)}</span>
        </div>
        <p style="text-align:center;margin:0 0 20px">
          <a href="${openUrl}" style="${BTN}">Open in MaverNote</a>
        </p>
        <p style="font-size:11px;color:${C.textTertiary};word-break:break-all">${esc(openUrl)}</p>
      `),
      category: 'Collaboration',
    };
  },

  emailVerification({ userName, verifyUrl, expiryHours = 24 }) {
    return {
      subject: 'Verify your MaverNote email',
      text: `Hi ${userName},\n\nVerify your MaverNote email address:\n${verifyUrl}\n\nThis link expires in ${expiryHours} hours.`,
      html: baseHtml('Verify Email', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">Verify your email</p>
        <p style="color:${C.textSecondary};margin:0 0 20px">Hi <strong>${esc(userName)}</strong>, confirm this email address to finish setting up MaverNote.</p>
        <p style="text-align:center;margin:0 0 20px"><a href="${verifyUrl}" style="${BTN}">Verify Email</a></p>
        <p style="font-size:12px;color:${C.textTertiary};margin:0 0 4px">This link expires in <strong>${expiryHours} hours</strong>.</p>
        <p style="font-size:11px;color:${C.textTertiary};word-break:break-all">${esc(verifyUrl)}</p>
      `),
      category: 'Account',
    };
  },

  securityNotice({ title, message, actionUrl, actionLabel }) {
    const action = actionUrl
      ? `<p style="text-align:center;margin:0 0 16px"><a href="${actionUrl}" style="${BTN}">${esc(actionLabel || 'Open MaverNote')}</a></p>`
      : '';
    return {
      subject: title || 'MaverNote account notice',
      text: `${title || 'MaverNote account notice'}\n\n${message || ''}${actionUrl ? `\n\n${actionUrl}` : ''}`,
      html: baseHtml(title || 'Account Notice', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">${esc(title || 'Account notice')}</p>
        <p style="color:${C.textSecondary};margin:0 0 20px;line-height:1.6">${esc(message || '')}</p>
        ${action}
      `),
      category: 'Account',
    };
  },

  accessChanged({ title, message, openUrl }) {
    return {
      subject: title || 'MaverNote access update',
      text: `${title || 'MaverNote access update'}\n\n${message || ''}${openUrl ? `\n\nOpen: ${openUrl}` : ''}`,
      html: baseHtml('Access Update', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">${esc(title || 'Access update')}</p>
        <p style="color:${C.textSecondary};margin:0 0 20px;line-height:1.6">${esc(message || '')}</p>
        ${openUrl ? `<p style="text-align:center;margin:0 0 16px"><a href="${openUrl}" style="${BTN}">Open MaverNote</a></p>` : ''}
      `),
      category: 'Collaboration',
    };
  },

  taskUpdate({ title, message, taskTitle, workspaceName, openUrl }) {
    return {
      subject: title || `Task update: ${taskTitle}`,
      text: `${title || 'Task update'}\n\n${taskTitle}${workspaceName ? ` (${workspaceName})` : ''}\n${message || ''}${openUrl ? `\n\nOpen: ${openUrl}` : ''}`,
      html: baseHtml('Task Update', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">${esc(title || 'Task update')}</p>
        <div style="background:${C.surface};border:1px solid ${C.border};border-left:4px solid ${C.primary};border-radius:8px;padding:16px;margin:0 0 20px">
          <p style="font-size:15px;font-weight:600;color:${C.text};margin:0 0 4px">${esc(taskTitle)}</p>
          ${workspaceName ? `<p style="font-size:12px;color:${C.textTertiary};margin:0 0 8px">Workspace: ${esc(workspaceName)}</p>` : ''}
          <p style="font-size:13px;color:${C.textSecondary};margin:0;line-height:1.5">${esc(message || '')}</p>
        </div>
        ${openUrl ? `<p style="text-align:center;margin:0 0 16px"><a href="${openUrl}" style="${BTN}">Open Task</a></p>` : ''}
      `),
      category: 'Task',
    };
  },

  billingNotice({ title, message, amount, planName, actionUrl }) {
    return {
      subject: title || 'MaverNote billing update',
      text: `${title || 'Billing update'}\n\n${message || ''}${planName ? `\nPlan: ${planName}` : ''}${amount ? `\nAmount: ${amount}` : ''}${actionUrl ? `\n\n${actionUrl}` : ''}`,
      html: baseHtml('Billing Update', `
        <p style="font-size:16px;font-weight:700;color:${C.text};margin:0 0 8px">${esc(title || 'Billing update')}</p>
        <p style="color:${C.textSecondary};margin:0 0 16px;line-height:1.6">${esc(message || '')}</p>
        ${(planName || amount) ? `
          <div style="background:${C.surface};border:1px solid ${C.border};border-radius:10px;padding:14px;margin:0 0 20px">
            ${planName ? `<p style="margin:0 0 6px;color:${C.text};font-weight:700">${esc(planName)}</p>` : ''}
            ${amount ? `<p style="margin:0;color:${C.textSecondary};font-size:13px">${esc(amount)}</p>` : ''}
          </div>
        ` : ''}
        ${actionUrl ? `<p style="text-align:center;margin:0 0 16px"><a href="${actionUrl}" style="${BTN}">Manage Billing</a></p>` : ''}
      `),
      category: 'Billing',
    };
  },
};

// ─── Provider implementations ─────────────────────────────────────────────────

class MailtrapProvider {
  constructor({ token, fromEmail, fromName, useSandbox, inboxId }) {
    this._token = token;
    this.fromEmail = fromEmail || 'hello@demomailtrap.co';
    this.fromName = fromName || 'MaverNote';
    this.useSandbox = Boolean(useSandbox);
    this.inboxId = inboxId ? String(inboxId).trim() : '';
  }

  async send({ to, subject, text, html, category }) {
    if (this.useSandbox && !this.inboxId) {
      throw new Error('Mailtrap sandbox selected but no inbox ID configured');
    }
    const toList = Array.isArray(to) ? to : [to];
    const body = JSON.stringify({
      from: { email: this.fromEmail, name: this.fromName },
      to: toList.map((e) => ({ email: String(e) })),
      subject,
      text,
      html,
      category: category || 'Transactional',
    });

    const url = this.useSandbox
      ? `https://sandbox.api.mailtrap.io/api/send/${encodeURIComponent(this.inboxId)}`
      : 'https://send.api.mailtrap.io/api/send';
    const headers = this.useSandbox
      ? { 'Content-Type': 'application/json', 'Api-Token': this._token }
      : { 'Content-Type': 'application/json', Authorization: `Bearer ${this._token}` };

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
    });

    if (!res.ok) {
      const msg = await res.text().catch(() => `HTTP ${res.status}`);
      throw new Error(`Mailtrap ${this.useSandbox ? 'Sandbox' : 'Sending'} API ${res.status}: ${msg}`);
    }
  }
}

class SMTPProvider {
  constructor({ host, port, user, pass, fromEmail, fromName, secure }) {
    const portNum = parseInt(String(port || '587'), 10);
    this._transport = nodemailer.createTransport({
      host,
      port: portNum,
      secure: typeof secure === 'boolean' ? secure : portNum === 465,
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
  'mailtrap_token', 'mailtrap_use_sandbox', 'mailtrap_inbox_id',
  'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_secure',
];

async function loadEmailSettings() {
  try {
    const rows = await queryAll(
      'SELECT key, value FROM app_settings WHERE key = ANY($1)',
      [SETTINGS_KEYS]
    );
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const envEnabled = String(process.env.EMAIL_ENABLED || '').trim();
    const envSandbox = String(process.env.MAILTRAP_USE_SANDBOX || '').trim();
    const envSmtpSecure = String(process.env.SMTP_SECURE || '').trim();
    return {
      enabled: m.email_enabled ? m.email_enabled === '1' : ['1', 'true', 'yes'].includes(envEnabled.toLowerCase()),
      provider: m.email_provider || process.env.EMAIL_PROVIDER || 'mailtrap',
      fromName: m.email_from_name || process.env.EMAIL_FROM_NAME || 'MaverNote',
      fromAddress: m.email_from_address || process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_FROM || 'hello@demomailtrap.co',
      mailtrapToken: m.mailtrap_token || process.env.MAILTRAP_API_KEY || process.env.MAILTRAP_TOKEN || '',
      mailtrapUseSandbox: m.mailtrap_use_sandbox ? m.mailtrap_use_sandbox === '1' : ['1', 'true', 'yes'].includes(envSandbox.toLowerCase()),
      mailtrapInboxId: m.mailtrap_inbox_id || process.env.MAILTRAP_INBOX_ID || '',
      smtpHost: m.smtp_host || process.env.SMTP_HOST || '',
      smtpPort: m.smtp_port || process.env.SMTP_PORT || '587',
      smtpUser: m.smtp_user || process.env.SMTP_USER || '',
      smtpPass: m.smtp_pass || process.env.SMTP_PASS || '',
      smtpSecure: m.smtp_secure ? m.smtp_secure === '1' : (envSmtpSecure ? ['1', 'true', 'yes'].includes(envSmtpSecure.toLowerCase()) : undefined),
    };
  } catch (e) {
    console.error('[email] loadEmailSettings error:', e.message);
    return {
      enabled: false, provider: 'mailtrap', fromName: 'MaverNote',
      fromAddress: 'hello@demomailtrap.co', mailtrapToken: '',
      mailtrapUseSandbox: false, mailtrapInboxId: '',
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
      useSandbox: settings.mailtrapUseSandbox,
      inboxId: settings.mailtrapInboxId,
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
      secure: settings.smtpSecure,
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
  mailtrap_use_sandbox: (v) => (v ? '1' : '0'),
  mailtrap_inbox_id:  (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, 50) : null),
  smtp_host:          (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : null),
  smtp_port:          (v) => { const n = parseInt(String(v), 10); return n > 0 && n < 65536 ? String(n) : null; },
  smtp_user:          (v) => (typeof v === 'string' ? v.trim().slice(0, 500) : null),
  smtp_pass:          (v) => (typeof v === 'string' && v.length > 0 ? v.slice(0, 500) : null),
  smtp_secure:        (v) => (v ? '1' : '0'),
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
  const recipients = (Array.isArray(to) ? to : [to])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (recipients.length === 0) {
    console.warn(`[email] Skipping "${template}" because no recipient address was provided`);
    return false;
  }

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
      const toStr = recipients.join(', ');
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
  const toForProvider = recipients.length === 1 ? recipients[0] : recipients;
  const toStr = recipients.join(', ');
  try {
    await provider.send({ to: toForProvider, subject, text, html, category });
    console.log(`[email] ✓ "${template}" → ${toStr}`);
    return true;
  } catch (e) {
    console.error(`[email] ✗ "${template}" → ${toStr}:`, e.message);
    return false;
  }
}

module.exports = { sendEmail, loadEmailSettings, saveEmailSettings, TEMPLATES };
