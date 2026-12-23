'use strict';

const { createTestApp } = require('../helpers');

// Policy cancellation and reinstatement, and the administrator password reset. These paths had
// code but no test before this file was added.
let app;
let admin;
let underwriter;
let supervisor;
let counter = 0;

beforeAll(async () => {
  app = await createTestApp();
  admin = await app.as('admin');
  underwriter = await app.as('uw.lee');
  supervisor = await app.as('sup.novak');
});

afterAll(async () => {
  await app.close();
});

async function boundPolicy(sumInsured = '400000.00') {
  counter += 1;
  const customer = await underwriter.post('/customers', { fullName: `Lifecycle Customer ${counter}`, email: `life.${counter}@example.com` });
  const property = await underwriter.post(`/customers/${customer.body.customerId}/properties`, {
    addressLine: `${counter} Lifecycle Road`, city: 'Lifetown', postcode: `LF${counter} 1AA`,
    constructionType: 'BRICK', yearBuilt: 1995, floodZone: 'LOW',
  });
  const quote = await underwriter.post('/policies/quote', {
    customerId: customer.body.customerId, propertyId: property.body.propertyId,
    sumInsured, deductible: '500.00', termStart: '2026-12-01',
  });
  expect(quote.status).toBe(200);
  const detail = await underwriter.get(`/policies/${quote.body.policyId}`);
  const bound = await underwriter.post(`/policies/${quote.body.policyId}/bind`, { version: detail.body.policy.version });
  expect(bound.status).toBe(200);
  const after = await underwriter.get(`/policies/${quote.body.policyId}`);
  return { policyId: quote.body.policyId, version: after.body.policy.version };
}

describe('cancellation and reinstatement', () => {
  test('a below-threshold cancellation refunds the unearned premium and writes a refund row', async () => {
    const { policyId, version } = await boundPolicy();
    const res = await underwriter.post(`/policies/${policyId}/cancel`, {
      version, cancelDate: '2026-12-22', reason: 'Customer request',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(res.body.refundCents).toBeGreaterThan(0);
    expect(res.body.refundCents).toBeLessThan(45600);
    const refund = await app.db.get('SELECT amount_cents, approved_by FROM refunds WHERE policy_id = ?', [policyId]);
    expect(refund.amount_cents).toBe(res.body.refundCents);
    expect(refund.approved_by).toMatch(/^AUTO/);
    const detail = await underwriter.get(`/policies/${policyId}`);
    expect(detail.body.policy.status).toBe('CANCELLED');
    expect(detail.body.events.map((e) => e.event_type)).toContain('CANCELLED');
  });

  test('a cancellation date before the term start is refused and the policy stays bound', async () => {
    const { policyId, version } = await boundPolicy();
    const res = await underwriter.post(`/policies/${policyId}/cancel`, {
      version, cancelDate: '2026-11-01', reason: 'Too early',
    });
    expect(res.status).toBe(400);
    const detail = await underwriter.get(`/policies/${policyId}`);
    expect(detail.body.policy.status).toBe('BOUND');
  });

  test('a stale version is refused with 409 and nothing changes', async () => {
    const { policyId, version } = await boundPolicy();
    const res = await underwriter.post(`/policies/${policyId}/cancel`, {
      version: version + 5, cancelDate: '2026-12-22', reason: 'Stale',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_VERSION');
    expect(await app.db.get('SELECT COUNT(*) AS n FROM refunds WHERE policy_id = ?', [policyId])).toEqual({ n: 0 });
  });

  test('a large refund needs a different supervisor to approve and is refused without one', async () => {
    const { policyId, version } = await boundPolicy('1500000.00');
    const detail = await underwriter.get(`/policies/${policyId}`);
    expect(detail.body.policy.premium_cents).toBeGreaterThan(50000);
    const refused = await underwriter.post(`/policies/${policyId}/cancel`, {
      version, cancelDate: '2026-12-02', reason: 'Large refund',
    });
    expect(refused.status).toBe(403);
    expect((await underwriter.get(`/policies/${policyId}`)).body.policy.status).toBe('BOUND');

    const approved = await underwriter.post(`/policies/${policyId}/cancel`, {
      version, cancelDate: '2026-12-02', reason: 'Large refund',
      approverUsername: 'sup.novak', approverPassword: app.passwords['sup.novak'],
    });
    expect(approved.status).toBe(200);
    const refund = await app.db.get('SELECT approved_by FROM refunds WHERE policy_id = ?', [policyId]);
    expect(refund.approved_by).toBe('sup.novak');
  });

  test('a cancelled policy can be reinstated inside 30 days, and only once', async () => {
    const { policyId, version } = await boundPolicy();
    await underwriter.post(`/policies/${policyId}/cancel`, { version, cancelDate: '2026-12-22', reason: 'Reinstate me' });
    const cancelled = (await underwriter.get(`/policies/${policyId}`)).body.policy;
    const res = await underwriter.post(`/policies/${policyId}/reinstate`, { version: cancelled.version });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('BOUND');
    const again = await underwriter.post(`/policies/${policyId}/reinstate`, { version: cancelled.version + 1 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
  });

  test('reinstatement is refused after 30 days', async () => {
    const { policyId, version } = await boundPolicy();
    await underwriter.post(`/policies/${policyId}/cancel`, { version, cancelDate: '2026-12-22', reason: 'Late' });
    const cancelled = (await underwriter.get(`/policies/${policyId}`)).body.policy;
    // Backdate the cancellation instead of moving the clock, which would expire every session.
    await app.db.run("UPDATE policy_events SET created_at = '2026-11-10T09:00:00.000Z' WHERE policy_id = ? AND event_type = 'CANCELLED'", [policyId]);
    const res = await underwriter.post(`/policies/${policyId}/reinstate`, { version: cancelled.version });
    expect(res.status).toBe(422);
    expect((await underwriter.get(`/policies/${policyId}`)).body.policy.status).toBe('CANCELLED');
  });

  test('a viewer cannot cancel a policy', async () => {
    const { policyId, version } = await boundPolicy();
    const viewer = await app.as('viewer.okafor');
    const res = await viewer.post(`/policies/${policyId}/cancel`, { version, cancelDate: '2026-12-22', reason: 'No' });
    expect(res.status).toBe(403);
  });
});

describe('administrator password reset', () => {
  async function userIdOf(username) {
    return (await app.db.get('SELECT user_id FROM users WHERE username = ?', [username])).user_id;
  }

  test('reset returns a temporary password, forces a change and ends the old sessions', async () => {
    const first = await app.login('bill.chen');
    expect(first.status).toBe(200);
    const id = await userIdOf('bill.chen');
    const reset = await admin.post(`/admin/users/${id}/reset-password`);
    expect(reset.status).toBe(200);
    expect(reset.body.username).toBe('bill.chen');
    expect(reset.body.temporaryPassword.length).toBeGreaterThanOrEqual(12);

    const oldSession = await app.withToken(first.body.token).get('/auth/me');
    expect(oldSession.status).toBe(401);
    expect((await app.login('bill.chen')).status).toBe(401);
    const fresh = await app.login('bill.chen', reset.body.temporaryPassword);
    expect(fresh.status).toBe(200);
    expect(fresh.body.user.mustChangePassword).toBe(true);
  });

  test('reset clears a lockout', async () => {
    for (let i = 0; i < 5; i += 1) await app.login('adj.ito', 'wrong-password-1');
    expect((await app.login('adj.ito')).status).toBe(423);
    const reset = await admin.post(`/admin/users/${await userIdOf('adj.ito')}/reset-password`);
    expect((await app.login('adj.ito', reset.body.temporaryPassword)).status).toBe(200);
  });

  test('the audit log records the reset without the temporary password', async () => {
    const reset = await admin.post(`/admin/users/${await userIdOf('viewer.okafor')}/reset-password`);
    const audit = await admin.get('/admin/audit');
    const text = JSON.stringify(audit.body);
    expect(text).toContain('PASSWORD_RESET');
    expect(text).not.toContain(reset.body.temporaryPassword);
  });

  test('a supervisor cannot reset a password and an unknown user is a 404', async () => {
    expect((await supervisor.post(`/admin/users/${await userIdOf('uw.patel')}/reset-password`)).status).toBe(403);
    expect((await admin.post('/admin/users/999999/reset-password')).status).toBe(404);
  });
});
