/**
 * Pending workspace invites for emails that do not yet have an account.
 * Accept via link token (must sign in with the same email) or auto-claim on register/login.
 */
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');

const INVITE_TTL_DAYS = Number(process.env.WORKSPACE_INVITE_TTL_DAYS || '14') || 14;

function hashToken(raw) {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function createMailTransport() {
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || user;
  if (!host || !user || !pass) return null;
  return { transport: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } }), from };
}

function maskEmail(e) {
  const [a, d] = String(e).split('@');
  if (!d) return '***';
  return `${a.slice(0, 2)}***@${d}`;
}

/**
 * @param {string} emailNormalized
 * @param {string} userId
 */
async function claimWorkspaceInvitesForUser(emailNormalized, userId) {
  const pending = await db.queryAll(
    `SELECT * FROM workspace_invites WHERE email_normalized = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
    [emailNormalized]
  );
  for (const inv of pending) {
    try {
      await db.transaction(async (client) => {
        const exists = await client.queryOne(
          'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
          [inv.workspace_id, userId]
        );
        if (!exists) {
          await client.execute(
            'INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)',
            [inv.workspace_id, userId, inv.role]
          );
        }
        await client.execute(
          'UPDATE workspace_invites SET accepted_at = NOW(), accepted_user_id = $1 WHERE id = $2',
          [userId, inv.id]
        );
      });
    } catch (e) {
      console.error('[workspace-invites] claim failed', inv.id, e.message);
    }
  }
}

async function createPendingInvite({ workspaceId, emailNormalized, role, invitedByUserId }) {
  const existing = await db.queryOne(
    `SELECT id FROM workspace_invites WHERE workspace_id = $1 AND email_normalized = $2 AND accepted_at IS NULL AND expires_at > NOW()`,
    [workspaceId, emailNormalized]
  );
  if (existing) {
    const err = new Error('An invite is already pending for this email');
    err.code = 'PENDING_EXISTS';
    throw err;
  }
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const id = uuidv4();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.execute(
    `INSERT INTO workspace_invites (id, workspace_id, email_normalized, role, token_hash, invited_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, workspaceId, emailNormalized, role, tokenHash, invitedByUserId, expiresAt]
  );
  return { id, rawToken, expiresAt };
}

async function getInvitePreview(rawToken) {
  const tokenHash = hashToken(rawToken);
  const inv = await db.queryOne(
    `SELECT wi.workspace_id, wi.email_normalized, wi.expires_at, w.name AS workspace_name
     FROM workspace_invites wi
     INNER JOIN workspaces w ON w.id = wi.workspace_id
     WHERE wi.token_hash = $1 AND wi.accepted_at IS NULL AND wi.expires_at > NOW()`,
    [tokenHash]
  );
  if (!inv) return null;
  return {
    workspace_id: inv.workspace_id,
    workspace_name: inv.workspace_name,
    email_hint: maskEmail(inv.email_normalized),
    expires_at: inv.expires_at,
  };
}

async function acceptInviteWithToken(rawToken, userId, userEmailNormalized) {
  const tokenHash = hashToken(String(rawToken).trim());
  const inv = await db.queryOne(
    `SELECT * FROM workspace_invites WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
    [tokenHash]
  );
  if (!inv) return { ok: false, error: 'Invalid or expired invite' };
  if (inv.email_normalized !== userEmailNormalized) {
    return { ok: false, error: 'Sign in with the invited email address to accept.' };
  }
  await db.transaction(async (client) => {
    const exists = await client.queryOne(
      'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [inv.workspace_id, userId]
    );
    if (!exists) {
      await client.execute(
        'INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)',
        [inv.workspace_id, userId, inv.role]
      );
    }
    await client.execute(
      'UPDATE workspace_invites SET accepted_at = NOW(), accepted_user_id = $1 WHERE id = $2',
      [userId, inv.id]
    );
  });
  return { ok: true, workspace_id: inv.workspace_id };
}

function sendInviteEmail(toEmail, workspaceName, acceptUrl) {
  const mailer = createMailTransport();
  if (!mailer) return false;
  const subject = `You're invited to workspace "${workspaceName}" on MaverNote`;
  const text = `You've been invited to collaborate on "${workspaceName}".\n\nOpen this link to join (sign in with this email):\n${acceptUrl}\n\nThis link expires in ${INVITE_TTL_DAYS} days.`;
  const safeName = String(workspaceName).replace(/</g, '');
  return mailer.transport
    .sendMail({
      from: mailer.from,
      to: toEmail,
      subject,
      text,
      html: `<p>You've been invited to collaborate on <strong>${safeName}</strong>.</p><p><a href="${acceptUrl}">Accept invitation</a></p><p>Or paste: ${acceptUrl}</p>`,
    })
    .then(() => true)
    .catch((e) => {
      console.error('[workspace-invites] email send failed:', e.message);
      return false;
    });
}

module.exports = {
  claimWorkspaceInvitesForUser,
  createPendingInvite,
  getInvitePreview,
  acceptInviteWithToken,
  sendInviteEmail,
  INVITE_TTL_DAYS,
};
