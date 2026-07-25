'use strict';

const { queryOne, execute } = require('./database');
const { sendEmail } = require('./email');

const SETTINGS_KEY = 'email_event_overrides';

const EMAIL_EVENTS = [
  { key: 'auth.email_verification', category: 'Account & Auth', label: 'Verify new account email', description: 'Send a verification link when a user creates an account.', defaultEnabled: true, implemented: true },
  { key: 'auth.email_verification_resend', category: 'Account & Auth', label: 'Resend email verification', description: 'Send a fresh verification link on request.', defaultEnabled: true, implemented: true },
  { key: 'auth.admin_new_user_pending', category: 'Account & Auth', label: 'Admin: new user pending approval', description: 'Notify admins when a new account is waiting for approval.', defaultEnabled: true, implemented: true },
  { key: 'auth.account_approved', category: 'Account & Auth', label: 'Account approved', description: 'Tell users when an admin approves their account.', defaultEnabled: true, implemented: true },
  { key: 'auth.account_rejected', category: 'Account & Auth', label: 'Account rejected or revoked', description: 'Notify users when access is rejected, revoked, or locked.', defaultEnabled: true, implemented: true },
  { key: 'auth.password_reset_requested', category: 'Account & Auth', label: 'Password reset requested', description: 'Send the forgot-password reset link.', defaultEnabled: true, implemented: true },
  { key: 'auth.password_changed', category: 'Account & Auth', label: 'Password changed', description: 'Confirm that a password was changed.', defaultEnabled: true, implemented: true },
  { key: 'auth.email_changed', category: 'Account & Auth', label: 'Email address changed', description: 'Verify the new address and warn the old one.', defaultEnabled: true, implemented: false },
  { key: 'auth.new_device_login', category: 'Account & Auth', label: 'New device login', description: 'Warn users about a sign-in from a new device or location.', defaultEnabled: true, implemented: false },
  { key: 'auth.two_factor_changed', category: 'Account & Auth', label: '2FA changed', description: 'Notify users when 2FA is enabled or disabled.', defaultEnabled: true, implemented: true },
  { key: 'auth.account_deleted', category: 'Account & Auth', label: 'Account deleted', description: 'Confirm account deletion and data retention details.', defaultEnabled: true, implemented: true },

  { key: 'workspace.invite_pending_user', category: 'Workspace Collaboration', label: 'Workspace invite: new user', description: 'Invite an email address that does not have an account yet.', defaultEnabled: true, implemented: true },
  { key: 'workspace.invite_existing_user', category: 'Workspace Collaboration', label: 'Workspace invite: existing user', description: 'Notify an existing user that they were added to a workspace.', defaultEnabled: true, implemented: true },
  { key: 'workspace.invite_reminder', category: 'Workspace Collaboration', label: 'Workspace invite reminder', description: 'Remind invited users who have not accepted yet.', defaultEnabled: true, implemented: true },
  { key: 'workspace.invite_expired', category: 'Workspace Collaboration', label: 'Workspace invite expired', description: 'Notify invitees or admins when an invite expires.', defaultEnabled: false, implemented: false },
  { key: 'workspace.invite_revoked', category: 'Workspace Collaboration', label: 'Workspace invite revoked', description: 'Notify people when an invitation is cancelled.', defaultEnabled: true, implemented: false },
  { key: 'workspace.member_joined', category: 'Workspace Collaboration', label: 'Workspace member joined', description: 'Notify workspace admins when a new member joins.', defaultEnabled: false, implemented: false },
  { key: 'workspace.role_changed', category: 'Workspace Collaboration', label: 'Workspace role changed', description: 'Notify users when their workspace role changes.', defaultEnabled: true, implemented: true },
  { key: 'workspace.member_removed', category: 'Workspace Collaboration', label: 'Removed from workspace', description: 'Notify users when they lose workspace access.', defaultEnabled: true, implemented: true },
  { key: 'workspace.ownership_transferred', category: 'Workspace Collaboration', label: 'Workspace ownership transferred', description: 'Notify old and new owners when ownership changes.', defaultEnabled: true, implemented: false },
  { key: 'workspace.deleted', category: 'Workspace Collaboration', label: 'Workspace deleted', description: 'Warn members when a workspace is deleted.', defaultEnabled: true, implemented: false },

  { key: 'project.invite', category: 'Project Collaboration', label: 'Project invite', description: 'Notify users when they are invited to a project/category.', defaultEnabled: true, implemented: true },
  { key: 'project.role_changed', category: 'Project Collaboration', label: 'Project role changed', description: 'Notify users when their project role changes.', defaultEnabled: true, implemented: true },
  { key: 'project.member_removed', category: 'Project Collaboration', label: 'Removed from project', description: 'Notify users when project access is removed.', defaultEnabled: true, implemented: true },
  { key: 'project.share_link_created', category: 'Project Collaboration', label: 'Project share link created', description: 'Notify admins when a public project link is created.', defaultEnabled: false, implemented: false },
  { key: 'project.share_link_revoked', category: 'Project Collaboration', label: 'Project share link revoked', description: 'Notify stakeholders when a public project link is revoked.', defaultEnabled: false, implemented: false },
  { key: 'project.sync_changed', category: 'Project Collaboration', label: 'Project sync changed', description: 'Notify admins when cross-workspace sync is created, fails, or stops.', defaultEnabled: true, implemented: false },

  { key: 'doc.invite', category: 'Document Collaboration', label: 'Document invite', description: 'Notify users when they are invited to a document.', defaultEnabled: true, implemented: true },
  { key: 'doc.role_changed', category: 'Document Collaboration', label: 'Document role changed', description: 'Notify users when their document permission changes.', defaultEnabled: true, implemented: true },
  { key: 'doc.member_removed', category: 'Document Collaboration', label: 'Removed from document', description: 'Notify users when document access is removed.', defaultEnabled: true, implemented: true },
  { key: 'doc.share_link_created', category: 'Document Collaboration', label: 'Document share link created', description: 'Notify admins when a public document link is created.', defaultEnabled: false, implemented: false },
  { key: 'doc.share_link_revoked', category: 'Document Collaboration', label: 'Document share link revoked', description: 'Notify stakeholders when a public document link is revoked.', defaultEnabled: false, implemented: false },
  { key: 'doc.comment', category: 'Document Collaboration', label: 'Document comment', description: 'Notify participants about new document comments.', defaultEnabled: true, implemented: false },
  { key: 'doc.mention', category: 'Document Collaboration', label: 'Document mention', description: 'Notify users when they are mentioned in a document.', defaultEnabled: true, implemented: false },
  { key: 'doc.deleted', category: 'Document Collaboration', label: 'Document deleted', description: 'Notify owners when an important document is deleted.', defaultEnabled: false, implemented: false },

  { key: 'task.assigned', category: 'Tasks & Reminders', label: 'Task assigned', description: 'Notify users when a task is assigned to them.', defaultEnabled: true, implemented: true },
  { key: 'task.unassigned', category: 'Tasks & Reminders', label: 'Task unassigned', description: 'Notify users when they are removed from a task.', defaultEnabled: false, implemented: true },
  { key: 'task.due_soon', category: 'Tasks & Reminders', label: 'Task due soon', description: 'Send due-soon task reminders.', defaultEnabled: true, implemented: true },
  { key: 'task.overdue', category: 'Tasks & Reminders', label: 'Task overdue', description: 'Send overdue task reminders.', defaultEnabled: true, implemented: true },
  { key: 'task.deadline_3d', category: 'Tasks & Reminders', label: 'Task deadline in 3 days', description: 'Auto-send reminder when a task deadline is 3 days away.', defaultEnabled: true, implemented: true },
  { key: 'task.deadline_1d', category: 'Tasks & Reminders', label: 'Task deadline tomorrow', description: 'Auto-send reminder when a task deadline is tomorrow.', defaultEnabled: true, implemented: true },
  { key: 'task.deadline_6h', category: 'Tasks & Reminders', label: 'Task deadline in 6 hours', description: 'Auto-send reminder when a task deadline is 6 hours away.', defaultEnabled: true, implemented: true },
  { key: 'task.deadline_due', category: 'Tasks & Reminders', label: 'Task deadline reached', description: 'Auto-send one reminder the moment a task hits its deadline.', defaultEnabled: true, implemented: true },
  { key: 'task.deadline_changed', category: 'Tasks & Reminders', label: 'Task deadline changed', description: 'Notify assignees when a task deadline changes.', defaultEnabled: true, implemented: true },
  { key: 'task.priority_important', category: 'Tasks & Reminders', label: 'Task marked important', description: 'Notify assignees when a task becomes important.', defaultEnabled: false, implemented: true },
  { key: 'task.status_changed', category: 'Tasks & Reminders', label: 'Task status changed', description: 'Notify assignees/watchers about major status changes.', defaultEnabled: false, implemented: true },
  { key: 'task.comment', category: 'Tasks & Reminders', label: 'Task comment', description: 'Notify participants about new task comments.', defaultEnabled: true, implemented: false },
  { key: 'task.mention', category: 'Tasks & Reminders', label: 'Task mention', description: 'Notify users when they are mentioned in a task.', defaultEnabled: true, implemented: false },
  { key: 'task.recurrence_created', category: 'Tasks & Reminders', label: 'Recurring task created', description: 'Notify assignees when a recurring task instance is created.', defaultEnabled: false, implemented: false },

  { key: 'digest.daily', category: 'Digests', label: 'Daily digest', description: 'Daily summary of today, overdue work, blockers, and reminders.', defaultEnabled: false, implemented: false },
  { key: 'digest.weekly', category: 'Digests', label: 'Weekly digest', description: 'Weekly summary of completed, overdue, upcoming, and project health.', defaultEnabled: false, implemented: false },
  { key: 'digest.inactivity', category: 'Digests', label: 'Inactivity digest', description: 'Re-engage users when a workspace has gone quiet.', defaultEnabled: false, implemented: false },
  { key: 'digest.admin', category: 'Digests', label: 'Admin digest', description: 'Admin summary of pending users, invites, errors, and delivery health.', defaultEnabled: false, implemented: false },

  { key: 'ai.job_completed', category: 'AI & Automation', label: 'AI job completed', description: 'Notify users when a long-running AI job finishes.', defaultEnabled: false, implemented: false },
  { key: 'ai.job_failed', category: 'AI & Automation', label: 'AI job failed', description: 'Notify users when an AI automation fails.', defaultEnabled: true, implemented: false },
  { key: 'ai.approval_needed', category: 'AI & Automation', label: 'AI approval needed', description: 'Ask a user to approve an AI-proposed action.', defaultEnabled: true, implemented: false },
  { key: 'ai.report_ready', category: 'AI & Automation', label: 'AI report ready', description: 'Send generated reports when ready.', defaultEnabled: false, implemented: false },

  { key: 'admin.email_delivery_failed', category: 'Admin & System', label: 'Email delivery failed', description: 'Alert admins when the email provider fails.', defaultEnabled: true, implemented: false },
  { key: 'admin.webhook_changed', category: 'Admin & System', label: 'Webhook changed', description: 'Notify admins when webhook settings change.', defaultEnabled: false, implemented: false },
  { key: 'admin.email_config_changed', category: 'Admin & System', label: 'Email config changed', description: 'Notify admins when email delivery settings change.', defaultEnabled: true, implemented: false },
  { key: 'admin.backup_success', category: 'Admin & System', label: 'Backup success', description: 'Notify admins when a scheduled backup succeeds.', defaultEnabled: false, implemented: false },
  { key: 'admin.backup_failed', category: 'Admin & System', label: 'Backup failed', description: 'Notify admins when backups fail.', defaultEnabled: true, implemented: false },
  { key: 'admin.storage_warning', category: 'Admin & System', label: 'Storage warning', description: 'Notify admins or users when storage nears limits.', defaultEnabled: true, implemented: false },
  { key: 'admin.suspicious_activity', category: 'Admin & System', label: 'Suspicious activity', description: 'Notify admins about rate limits or unusual auth behavior.', defaultEnabled: true, implemented: false },

  { key: 'billing.trial_started', category: 'Billing & Lifecycle', label: 'Trial started', description: 'Welcome billing owners to a new trial.', defaultEnabled: true, implemented: true },
  { key: 'billing.trial_ending', category: 'Billing & Lifecycle', label: 'Trial ending soon', description: 'Warn billing owners before a trial expires.', defaultEnabled: true, implemented: false },
  { key: 'billing.payment_succeeded', category: 'Billing & Lifecycle', label: 'Payment succeeded', description: 'Send receipt and invoice availability.', defaultEnabled: true, implemented: true },
  { key: 'billing.payment_failed', category: 'Billing & Lifecycle', label: 'Payment failed', description: 'Ask billing owners to update payment method.', defaultEnabled: true, implemented: true },
  { key: 'billing.plan_changed', category: 'Billing & Lifecycle', label: 'Plan changed', description: 'Notify billing owners when a plan changes.', defaultEnabled: true, implemented: true },
  { key: 'billing.subscription_cancelled', category: 'Billing & Lifecycle', label: 'Subscription cancelled', description: 'Confirm subscription cancellation.', defaultEnabled: true, implemented: true },
  { key: 'product.welcome', category: 'Billing & Lifecycle', label: 'Welcome onboarding', description: 'Send onboarding emails after signup.', defaultEnabled: false, implemented: false },
  { key: 'product.feature_announcement', category: 'Billing & Lifecycle', label: 'Feature announcement', description: 'Send product updates and changelogs.', defaultEnabled: false, implemented: false },
  { key: 'product.export_ready', category: 'Billing & Lifecycle', label: 'Data export ready', description: 'Notify users when an export is ready.', defaultEnabled: true, implemented: false },
  { key: 'product.import_finished', category: 'Billing & Lifecycle', label: 'Import finished', description: 'Notify users when an import succeeds or fails.', defaultEnabled: false, implemented: false },
];

const EVENT_MAP = new Map(EMAIL_EVENTS.map((event) => [event.key, event]));

async function loadOverrides() {
  try {
    const row = await queryOne('SELECT value FROM app_settings WHERE key = $1', [SETTINGS_KEY]);
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    console.error('[email-events] loadOverrides error:', e.message);
    return {};
  }
}

function materialize(overrides) {
  return EMAIL_EVENTS.map((event) => ({
    ...event,
    enabled: typeof overrides[event.key]?.enabled === 'boolean' ? overrides[event.key].enabled : event.defaultEnabled,
  }));
}

async function listEmailEvents() {
  return materialize(await loadOverrides());
}

async function isEmailEventEnabled(key) {
  const event = EVENT_MAP.get(key);
  if (!event) return true;
  const overrides = await loadOverrides();
  return typeof overrides[key]?.enabled === 'boolean' ? overrides[key].enabled : event.defaultEnabled;
}

async function updateEmailEvents(updates) {
  const current = await loadOverrides();
  for (const item of Array.isArray(updates) ? updates : []) {
    if (!item || !EVENT_MAP.has(item.key)) continue;
    if (typeof item.enabled !== 'boolean') continue;
    current[item.key] = { ...(current[item.key] || {}), enabled: item.enabled };
  }
  await execute(
    'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
    [SETTINGS_KEY, JSON.stringify(current)]
  );
  return materialize(current);
}

async function sendEmailEvent(key, emailOptions) {
  if (!(await isEmailEventEnabled(key))) {
    const to = Array.isArray(emailOptions?.to) ? emailOptions.to.join(', ') : emailOptions?.to;
    console.log(`[email-events] disabled "${key}" -> ${to || ''}`);
    return false;
  }
  return sendEmail(emailOptions);
}

module.exports = {
  EMAIL_EVENTS,
  listEmailEvents,
  updateEmailEvents,
  isEmailEventEnabled,
  sendEmailEvent,
};
