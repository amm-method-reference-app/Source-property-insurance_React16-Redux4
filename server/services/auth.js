'use strict';

const crypto = require('crypto');
const { hashPassword, verifyPassword, generateTemporaryPassword, sha256Hex } = require('../security/password');
const { ROLES, assertPermission } = require('../security/permissions');
const { unauthorized, badRequest, forbidden, conflict, notFound, AppError } = require('../errors');
const { nowIso, addMinutes } = require('../domain/dates');
const { requireUsername, requireText } = require('../domain/validation');
const { recordAudit } = require('./audit');

const GENERIC_LOGIN_FAILURE = 'Invalid username or password';

function createAuthService({ db, config, clock, logger }) {
  const now = () => nowIso(clock);

  async function loadPermissions(roleCode) {
    const rows = await db.all('SELECT permission_code FROM role_permissions WHERE role_code = ?', [roleCode]);
    return rows.map((r) => r.permission_code);
  }

  async function sessionUser(user) {
    return {
      userId: user.user_id,
      username: user.username,
      fullName: user.full_name,
      role: user.role_code,
      roleName: (ROLES[user.role_code] || {}).name || user.role_code,
      permissions: await loadPermissions(user.role_code),
      mustChangePassword: user.must_change_password === 1,
    };
  }

  async function auditLogin(username, outcome, detail) {
    await recordAudit(db, { actor: username || 'unknown', action: 'LOGIN', entityType: 'USER', entityId: username || '-', outcome, detail }, clock);
  }

  return {
    /**
     * Verifies credentials. Failed attempts are counted per user; reaching the threshold locks
     * the account until `lockedUntil`. The response never reveals which half of the pair was wrong.
     */
    async login(rawUsername, password) {
      const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
      if (!username || typeof password !== 'string' || password.length === 0) {
        throw unauthorized(GENERIC_LOGIN_FAILURE);
      }
      const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
      if (!user || !user.is_active) {
        await auditLogin(username, 'FAILURE', 'Unknown or inactive account');
        throw unauthorized(GENERIC_LOGIN_FAILURE);
      }
      if (user.locked_until && Date.parse(user.locked_until) > Date.parse(now())) {
        await auditLogin(username, 'DENIED', 'Account locked');
        throw new AppError(423, 'ACCOUNT_LOCKED', `Account is locked until ${user.locked_until}`);
      }
      const ok = await verifyPassword(password, user.password_hash);
      if (!ok) {
        const attempts = user.failed_attempts + 1;
        const lock = attempts >= config.lockoutThreshold ? addMinutes(now(), config.lockoutMinutes) : null;
        await db.run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE user_id = ?',
          [lock ? 0 : attempts, lock, user.user_id]);
        await auditLogin(username, 'FAILURE', lock ? 'Lockout threshold reached' : `Failed attempt ${attempts}`);
        if (lock) logger.warn('account locked after failed logins', { username });
        throw unauthorized(GENERIC_LOGIN_FAILURE);
      }

      const token = crypto.randomBytes(32).toString('hex');
      const createdAt = now();
      await db.transaction(async (tx) => {
        await tx.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE user_id = ?', [user.user_id]);
        await tx.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
          [sha256Hex(token), user.user_id, createdAt, addMinutes(createdAt, config.sessionIdleMinutes)]);
        await recordAudit(tx, { actor: username, action: 'LOGIN', entityType: 'USER', entityId: username, outcome: 'SUCCESS' }, clock);
      });
      logger.info('login succeeded', { username });
      return { token, user: await sessionUser(user) };
    },

    /** Resolves a bearer token to the signed-in user, sliding the idle timeout forward. */
    async authenticate(token) {
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw unauthorized('Please sign in');
      const row = await db.get(
        `SELECT s.token_hash, s.expires_at, u.*
           FROM sessions s JOIN users u ON u.user_id = s.user_id
          WHERE s.token_hash = ?`,
        [sha256Hex(token)],
      );
      if (!row) throw unauthorized('Your session is not recognised. Please sign in again.');
      if (Date.parse(row.expires_at) <= Date.parse(now()) || !row.is_active) {
        await db.run('DELETE FROM sessions WHERE token_hash = ?', [row.token_hash]);
        throw unauthorized('Your session has expired. Please sign in again.');
      }
      await db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?',
        [addMinutes(now(), config.sessionIdleMinutes), row.token_hash]);
      return sessionUser(row);
    },

    /**
     * Two-person control: a second, different signed-in user confirms a high-value action by
     * entering their own password. Returns that user's permissions; the caller checks them.
     */
    async verifyApprover(rawUsername, password) {
      const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
      const user = username ? await db.get('SELECT * FROM users WHERE username = ? AND is_active = 1', [username]) : null;
      if (!user || !(await verifyPassword(String(password || ''), user.password_hash))) {
        throw unauthorized('Approver credentials were not accepted');
      }
      return sessionUser(user);
    },

    async logout(token) {
      if (typeof token === 'string' && token) {
        await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256Hex(token)]);
      }
      return { loggedOut: true };
    },

    async changePassword(actor, currentPassword, newPassword) {
      const row = await db.get('SELECT * FROM users WHERE user_id = ?', [actor.userId]);
      if (!row) throw notFound('User');
      if (!(await verifyPassword(currentPassword || '', row.password_hash))) {
        throw badRequest('Current password is incorrect');
      }
      if (typeof newPassword !== 'string' || newPassword.length < config.passwordMinLength
          || !/[0-9]/.test(newPassword) || !/[A-Za-z]/.test(newPassword)) {
        throw badRequest(`New password must be at least ${config.passwordMinLength} characters with a letter and a digit`);
      }
      if (newPassword === currentPassword) throw badRequest('New password must differ from the current password');
      const hash = await hashPassword(newPassword);
      await db.transaction(async (tx) => {
        await tx.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE user_id = ?', [hash, actor.userId]);
        await tx.run('DELETE FROM sessions WHERE user_id = ?', [actor.userId]);
        await recordAudit(tx, { actor: actor.username, action: 'PASSWORD_CHANGE', entityType: 'USER', entityId: actor.username, outcome: 'SUCCESS' }, clock);
      });
      return { changed: true, message: 'Password changed. Please sign in again.' };
    },

    /** Admin: creates a user with a one-time temporary password returned only in this response. */
    async createUser(actor, input) {
      assertPermission(actor, 'admin.users');
      const username = requireUsername(input.username);
      const fullName = requireText(input.fullName, 'Full name', 80);
      const role = input.role;
      if (!ROLES[role]) throw badRequest('Role is not recognised');
      const temporary = generateTemporaryPassword();
      const hash = await hashPassword(temporary);
      try {
        await db.transaction(async (tx) => {
          const result = await tx.run(
            `INSERT INTO users (username, full_name, role_code, password_hash, is_active, must_change_password, failed_attempts, created_at)
             VALUES (?, ?, ?, ?, 1, 1, 0, ?)`,
            [username, fullName, role, hash, now()],
          );
          await recordAudit(tx, { actor: actor.username, action: 'USER_CREATE', entityType: 'USER', entityId: result.lastID, outcome: 'SUCCESS', detail: `role=${role}` }, clock);
        });
      } catch (err) {
        if (/UNIQUE/.test(err.message)) throw conflict('That username already exists', 'DUPLICATE_USERNAME');
        throw err;
      }
      return { username, temporaryPassword: temporary, mustChangePassword: true };
    },

    async resetPassword(actor, userId) {
      assertPermission(actor, 'admin.users');
      const user = await db.get('SELECT user_id, username FROM users WHERE user_id = ?', [userId]);
      if (!user) throw notFound('User');
      const temporary = generateTemporaryPassword();
      const hash = await hashPassword(temporary);
      await db.transaction(async (tx) => {
        await tx.run('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE user_id = ?', [hash, userId]);
        await tx.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
        await recordAudit(tx, { actor: actor.username, action: 'PASSWORD_RESET', entityType: 'USER', entityId: user.username, outcome: 'SUCCESS' }, clock);
      });
      return { username: user.username, temporaryPassword: temporary };
    },

    async setActive(actor, userId, isActive) {
      assertPermission(actor, 'admin.users');
      if (userId === actor.userId && !isActive) throw forbidden('You cannot deactivate your own account');
      const user = await db.get('SELECT user_id, username FROM users WHERE user_id = ?', [userId]);
      if (!user) throw notFound('User');
      await db.transaction(async (tx) => {
        await tx.run('UPDATE users SET is_active = ? WHERE user_id = ?', [isActive ? 1 : 0, userId]);
        if (!isActive) await tx.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
        await recordAudit(tx, { actor: actor.username, action: isActive ? 'USER_ENABLE' : 'USER_DISABLE', entityType: 'USER', entityId: user.username, outcome: 'SUCCESS' }, clock);
      });
      return { username: user.username, isActive: Boolean(isActive) };
    },

    listUsers(actor) {
      assertPermission(actor, 'admin.users');
      return db.all(
        `SELECT user_id, username, full_name, role_code, is_active, must_change_password, locked_until
           FROM users ORDER BY username`,
      );
    },

    async purgeExpiredSessions() {
      const result = await db.run('DELETE FROM sessions WHERE expires_at <= ?', [now()]);
      return result.changes;
    },
  };
}

module.exports = { createAuthService, GENERIC_LOGIN_FAILURE };
