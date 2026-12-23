'use strict';

const { createTestApp } = require('../helpers');
const { sha256Hex } = require('../../../server/security/password');

// Each test here moves the clock, so every test gets its own database and server.
let app;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(async () => {
  await app.close();
});

test('an idle session expires after the configured minutes and is removed', async () => {
  const res = await app.login('viewer.okafor');
  const client = app.withToken(res.body.token);
  app.advanceMinutes(31);
  const expired = await client.get('/auth/me');
  expect(expired.status).toBe(401);
  expect(expired.body.error.message).toMatch(/expired/);
  const row = await app.db.get('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?', [sha256Hex(res.body.token)]);
  expect(row.n).toBe(0);
});

test('activity slides the idle window forward', async () => {
  const res = await app.login('viewer.okafor');
  const client = app.withToken(res.body.token);
  app.advanceMinutes(20);
  expect((await client.get('/auth/me')).status).toBe(200);
  app.advanceMinutes(20);
  expect((await client.get('/auth/me')).status).toBe(200);
});

test('five consecutive failures lock the account; the correct password is then refused', async () => {
  for (let i = 0; i < 4; i += 1) {
    expect((await app.login('bill.chen', 'wrong-password-1')).status).toBe(401);
  }
  const fifth = await app.login('bill.chen', 'wrong-password-1');
  expect(fifth.status).toBe(401);
  const locked = await app.login('bill.chen');
  expect(locked.status).toBe(423);
  expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
});

test('the lock lifts after the lockout window', async () => {
  for (let i = 0; i < 5; i += 1) await app.login('bill.chen', 'wrong-password-1');
  expect((await app.login('bill.chen')).status).toBe(423);
  app.advanceMinutes(16);
  expect((await app.login('bill.chen')).status).toBe(200);
});

test('a successful login resets the failure count', async () => {
  for (let i = 0; i < 3; i += 1) await app.login('bill.chen', 'wrong-password-1');
  expect((await app.login('bill.chen')).status).toBe(200);
  for (let i = 0; i < 4; i += 1) await app.login('bill.chen', 'wrong-password-1');
  expect((await app.login('bill.chen')).status).toBe(200);
});

test('failed logins are audited without the password', async () => {
  await app.login('bill.chen', 'wrong-password-1');
  const row = await app.db.get("SELECT outcome, detail FROM audit_log WHERE action = 'LOGIN' AND entity_id = 'bill.chen' ORDER BY audit_id DESC LIMIT 1");
  expect(row.outcome).toBe('FAILURE');
  expect(JSON.stringify(row)).not.toContain('wrong-password-1');
});

test('an inactive user cannot sign in', async () => {
  const admin = await app.as('admin');
  const users = await admin.get('/admin/users');
  const target = users.body.find((u) => u.username === 'viewer.okafor');
  const deactivated = await admin.post(`/admin/users/${target.user_id}/active`, { active: false });
  expect(deactivated.status).toBe(200);
  expect((await app.login('viewer.okafor')).status).toBe(401);
});
