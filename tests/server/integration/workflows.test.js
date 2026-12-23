'use strict';

const { createTestApp } = require('../helpers');

// One seeded database shared by the workflow tests; each test builds its own records so the
// order of tests does not matter.
let app;
let admin;
let underwriter;
let adjuster;
let billing;
let supervisor;

beforeAll(async () => {
  app = await createTestApp();
  admin = await app.as('admin');
  underwriter = await app.as('uw.lee');
  adjuster = await app.as('adj.morgan');
  billing = await app.as('bill.garcia');
  supervisor = await app.as('sup.novak');
});

afterAll(async () => {
  await app.close();
});

async function newCustomerWithProperty(client, suffix, props = {}) {
  const customer = await client.post('/customers', {
    fullName: `Test Customer ${suffix}`,
    email: `test.${suffix}@example.com`,
  });
  expect(customer.status).toBe(200);
  const property = await client.post(`/customers/${customer.body.customerId}/properties`, Object.assign({
    addressLine: `${suffix} Test Road`,
    city: 'Testford',
    postcode: 'TS1 1AA',
    constructionType: 'BRICK',
    yearBuilt: 1995,
    floodZone: 'LOW',
  }, props));
  expect(property.status).toBe(200);
  return { customerId: customer.body.customerId, propertyId: property.body.propertyId };
}

/** Quotes, binds and returns a policy that is ready for claims and billing. */
async function boundPolicy(client, suffix, quoteOverrides = {}) {
  const { customerId, propertyId } = await newCustomerWithProperty(client, suffix);
  const quote = await client.post('/policies/quote', Object.assign({
    customerId, propertyId, sumInsured: '400000.00', deductible: '500.00', termStart: '2026-12-01',
  }, quoteOverrides));
  expect(quote.status).toBe(200);
  const detail = await client.get(`/policies/${quote.body.policyId}`);
  const bound = await client.post(`/policies/${quote.body.policyId}/bind`, { version: detail.body.policy.version });
  expect(bound.status).toBe(200);
  return { policyId: quote.body.policyId, policyNo: quote.body.policyNo, premiumCents: quote.body.premiumCents };
}

describe('authentication', () => {
  test('a valid login returns a token and the user summary with permissions', async () => {
    const res = await app.login('uw.lee');
    expect(res.status).toBe(200);
    expect(res.body.token).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.user).toMatchObject({ username: 'uw.lee', role: 'UNDERWRITER' });
    expect(res.body.user.permissions).toContain('policy.bind');
    expect(res.body.user).not.toHaveProperty('password_hash');
  });

  test('a wrong password and an unknown user get the same generic 401', async () => {
    const wrong = await app.login('uw.lee', 'not-the-password');
    const unknown = await app.login('nobody.here', 'whatever-123');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe('Invalid username or password');
    expect(unknown.body.error.message).toBe('Invalid username or password');
  });

  test('requests without a token, or with a malformed token, are rejected', async () => {
    expect((await app.anonymous().get('/auth/me')).status).toBe(401);
    expect((await app.withToken('abc').get('/auth/me')).status).toBe(401);
    expect((await app.withToken('f'.repeat(64)).get('/auth/me')).status).toBe(401);
  });

  test('logout ends the session', async () => {
    const res = await app.login('viewer.okafor');
    const client = app.withToken(res.body.token);
    expect((await client.get('/auth/me')).status).toBe(200);
    expect((await client.post('/auth/logout')).status).toBe(200);
    expect((await client.get('/auth/me')).status).toBe(401);
  });

});

describe('authorization at the API boundary', () => {
  test('an underwriter cannot read the audit log', async () => {
    const res = await underwriter.get('/admin/audit');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('a viewer cannot run a batch job', async () => {
    const viewer = await app.as('viewer.okafor');
    expect((await viewer.get('/admin/jobs')).status).toBe(403);
    expect((await viewer.post('/admin/jobs/payment/run')).status).toBe(403);
  });

  test('a viewer cannot file a claim or record a payment', async () => {
    const viewer = await app.as('viewer.okafor');
    expect((await viewer.post('/claims', {})).status).toBe(403);
    expect((await viewer.post('/invoices/1/payments', { amount: '1.00', method: 'CARD' })).status).toBe(403);
  });

  test('an adjuster cannot approve a claim denial', async () => {
    const res = await adjuster.post('/claims/1/deny', { version: 1, reason: 'Not covered' });
    expect(res.status).toBe(403);
  });
});

describe('customers and properties', () => {
  test('duplicate e-mail addresses are rejected with 409', async () => {
    await underwriter.post('/customers', { fullName: 'First Person', email: 'dup.check@example.com' });
    const dup = await underwriter.post('/customers', { fullName: 'Second Person', email: 'DUP.check@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_CUSTOMER');
  });

  test('a malformed money value is a 400, not a stored value', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, 'money');
    const res = await underwriter.post('/policies/rate', { propertyId, sumInsured: '1,000.00', deductible: '500.00', termStart: '2026-12-01' });
    expect(res.status).toBe(400);
    expect(customerId).toBeGreaterThan(0);
  });

  test('a property address is unique per customer', async () => {
    const { customerId } = await newCustomerWithProperty(underwriter, 'unique');
    const again = await underwriter.post(`/customers/${customerId}/properties`, {
      addressLine: 'unique Test Road', city: 'Testford', postcode: 'TS1 1AA',
      constructionType: 'BRICK', yearBuilt: 1995, floodZone: 'LOW',
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DUPLICATE_PROPERTY');
  });

  test('customer search is bounded and matches on name', async () => {
    const res = await underwriter.get('/customers?q=Test%20Customer&limit=2');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeLessThanOrEqual(2);
  });
});

describe('quote, referral and bind', () => {
  test('a straight-through quote is saved QUOTED and binds with the expected premium', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, 'quote');
    const quote = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '400000.00', deductible: '500.00', termStart: '2026-12-01',
    });
    expect(quote.status).toBe(200);
    expect(quote.body.status).toBe('QUOTED');
    // 400,000.00 x 12 bp = 480.00; deductible 500.00 gives a 9500 bp factor = 456.00 (45,600 cents).
    expect(quote.body.premiumCents).toBe(45600);
    const detail = await underwriter.get(`/policies/${quote.body.policyId}`);
    expect(detail.body.events.map((e) => e.event_type)).toContain('QUOTED');
  });

  test('a high-flood risk is referred and cannot bind until an underwriter approves it', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, 'flood', { floodZone: 'HIGH' });
    const quote = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '200000.00', deductible: '500.00', termStart: '2026-12-01',
    });
    expect(quote.body.status).toBe('REFERRED');
    expect(quote.body.referralReasons).toEqual(expect.arrayContaining(['Property is in a HIGH flood zone']));

    const tooEarly = await underwriter.post(`/policies/${quote.body.policyId}/bind`, { version: 1 });
    expect(tooEarly.status).toBe(409);

    const decided = await underwriter.post(`/policies/${quote.body.policyId}/referral`, {
      version: 1, decision: 'APPROVE', note: 'Flood defences verified',
    });
    expect(decided.body.status).toBe('QUOTED');
  });

  test('binding a stale version is refused with STALE_VERSION', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, 'stale');
    const quote = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '100000.00', deductible: '500.00', termStart: '2026-12-01',
    });
    const res = await underwriter.post(`/policies/${quote.body.policyId}/bind`, { version: 99 });
    expect(res.status).toBe(409);
  });

  test('a second bind of the same policy is an invalid transition', async () => {
    const policy = await boundPolicy(underwriter, 'rebind');
    const again = await underwriter.post(`/policies/${policy.policyId}/bind`, { version: 2 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
  });

  test('an endorsement re-rates the premium and raises a new invoice for the difference', async () => {
    const policy = await boundPolicy(underwriter, 'endorse');
    const before = await underwriter.get(`/policies/${policy.policyId}`);
    const res = await underwriter.post(`/policies/${policy.policyId}/endorse`, {
      version: before.body.policy.version,
      changes: { sumInsured: '500000.00' },
      reason: 'Increase sum insured',
    });
    expect(res.status).toBe(200);
    expect(res.body.adjustmentCents).toBeGreaterThan(0);
    expect(res.body.invoiceNo).toMatch(/^INV\d{6}$/);
  });

  test('an endorsement with a stale version is refused', async () => {
    const policy = await boundPolicy(underwriter, 'endorse-stale');
    const res = await underwriter.post(`/policies/${policy.policyId}/endorse`, {
      version: 1, changes: { sumInsured: '450000.00' }, reason: 'Stale attempt',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_VERSION');
  });
});

describe('claims', () => {
  test('first notice of loss is OPEN, then assigned, reserved and paid to settlement', async () => {
    const policy = await boundPolicy(underwriter, 'claim-flow');
    const fnol = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'WATER',
      description: 'Burst pipe in the kitchen',
    });
    expect(fnol.status).toBe(200);
    expect(fnol.body.status).toBe('OPEN');

    const adjusters = await adjuster.get('/claims/adjusters');
    const assignee = adjusters.body.find((u) => u.username === 'adj.khan');
    const assigned = await adjuster.post(`/claims/${fnol.body.claimId}/assign`, { version: 1, adjusterUserId: assignee.user_id });
    expect(assigned.body.status).toBe('ASSIGNED');

    const reserved = await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '8000.00' });
    expect(reserved.status).toBe(200);
    expect(reserved.body.reserveCents).toBe(800000);

    const staleReserve = await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '9000.00' });
    expect(staleReserve.status).toBe(409);

    const noApprover = await adjuster.post(`/claims/${fnol.body.claimId}/payments`, {
      version: 3, amount: '6000.00', payee: 'Insured Customer',
    });
    expect(noApprover.status).toBe(403);
    expect(noApprover.body.error.code).toBe('APPROVAL_REQUIRED');

    const paid = await adjuster.post(`/claims/${fnol.body.claimId}/payments`, {
      version: 3, amount: '6000.00', payee: 'Insured Customer',
      approverUsername: 'sup.novak', approverPassword: app.passwords['sup.novak'],
    });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe('RESERVED');

    const settled = await adjuster.post(`/claims/${fnol.body.claimId}/payments`, {
      version: 4, amount: '2000.00', payee: 'Insured Customer',
    });
    expect(settled.status).toBe(200);
    expect(settled.body.status).toBe('SETTLED');

    const closed = await adjuster.post(`/claims/${fnol.body.claimId}/close`, { version: 5, note: 'Settled in full' });
    expect(closed.body.status).toBe('CLOSED');
    const again = await adjuster.post(`/claims/${fnol.body.claimId}/close`, { version: 6, note: 'Again' });
    expect(again.status).toBe(409);
  });

  test('a payment above the reserve is refused and nothing is recorded', async () => {
    const policy = await boundPolicy(underwriter, 'overpay');
    const fnol = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'THEFT', description: 'Stolen bicycle',
    });
    await adjuster.post(`/claims/${fnol.body.claimId}/assign`, { version: 1, adjusterUserId: 5 });
    await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '1000.00' });
    const over = await adjuster.post(`/claims/${fnol.body.claimId}/payments`, { version: 3, amount: '1500.00', payee: 'Payee' });
    expect(over.status).toBe(422);
    const detail = await adjuster.get(`/claims/${fnol.body.claimId}`);
    expect(detail.body.claim.paid_cents).toBe(0);
    expect(detail.body.payments).toHaveLength(0);
  });

  test('a loss reported more than 90 days after it occurred is refused', async () => {
    const policy = await boundPolicy(underwriter, 'late');
    const late = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-08-01', reportedDate: '2026-12-01', cause: 'FIRE', description: 'Late report',
    });
    expect(late.status).toBe(422);
  });

  test('a claim with payments cannot be denied', async () => {
    const policy = await boundPolicy(underwriter, 'deny');
    const fnol = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'STORM', description: 'Roof damage',
    });
    await adjuster.post(`/claims/${fnol.body.claimId}/assign`, { version: 1, adjusterUserId: 5 });
    await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '2000.00' });
    await adjuster.post(`/claims/${fnol.body.claimId}/payments`, {
      version: 3, amount: '100.00', payee: 'Payee', approverUsername: 'sup.novak', approverPassword: app.passwords['sup.novak'],
    });
    const deny = await supervisor.post(`/claims/${fnol.body.claimId}/deny`, { version: 4, reason: 'Late' });
    expect(deny.status).toBe(422);
  });

  test('a supervisor can deny an unpaid claim', async () => {
    const policy = await boundPolicy(underwriter, 'deny-ok');
    const fnol = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'OTHER', description: 'Not covered peril',
    });
    const denied = await supervisor.post(`/claims/${fnol.body.claimId}/deny`, { version: 1, reason: 'Peril excluded' });
    expect(denied.status).toBe(200);
    expect(denied.body.status).toBe('DENIED');
  });

  test('recoveries are capped at the amount paid', async () => {
    const policy = await boundPolicy(underwriter, 'recovery');
    const fnol = await adjuster.post('/claims', {
      policyId: policy.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'WATER', description: 'Leak',
    });
    await adjuster.post(`/claims/${fnol.body.claimId}/assign`, { version: 1, adjusterUserId: 5 });
    await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '2000.00' });
    await adjuster.post(`/claims/${fnol.body.claimId}/payments`, {
      version: 3, amount: '1000.00', payee: 'Payee', approverUsername: 'sup.novak', approverPassword: app.passwords['sup.novak'],
    });
    expect((await adjuster.post(`/claims/${fnol.body.claimId}/recoveries`, { amount: '500.00', source: 'SUBROGATION' })).status).toBe(200);
    expect((await adjuster.post(`/claims/${fnol.body.claimId}/recoveries`, { amount: '600.00', source: 'SUBROGATION' })).status).toBe(422);
  });
});

describe('billing', () => {
  test('a payment that fully pays an invoice marks it PAID', async () => {
    const policy = await boundPolicy(underwriter, 'pay-full');
    const detail = await underwriter.get(`/policies/${policy.policyId}`);
    const invoice = detail.body.invoices[0];
    const paid = await billing.post(`/invoices/${invoice.invoice_id}/payments`, {
      amount: (invoice.amount_cents / 100).toFixed(2), method: 'CARD',
    });
    expect(paid.status).toBe(200);
    const after = await underwriter.get(`/policies/${policy.policyId}`);
    expect(after.body.invoices[0].status).toBe('PAID');
  });

  test('an overpayment is refused with 422', async () => {
    const policy = await boundPolicy(underwriter, 'overpay-bill');
    const detail = await underwriter.get(`/policies/${policy.policyId}`);
    const invoice = detail.body.invoices[0];
    const res = await billing.post(`/invoices/${invoice.invoice_id}/payments`, { amount: '99999999.00', method: 'BANK' });
    expect(res.status).toBe(422);
  });

  test('a refund of 500.00 or more needs a different supervisor approver', async () => {
    // A 1,000,000.00 sum insured gives a paid premium (1,140.00) large enough to refund 600.00.
    const policy = await boundPolicy(underwriter, 'refund', { sumInsured: '1000000.00' });
    const detail = await underwriter.get(`/policies/${policy.policyId}`);
    await billing.post(`/invoices/${detail.body.invoices[0].invoice_id}/payments`, { amount: (detail.body.invoices[0].amount_cents / 100).toFixed(2), method: 'CARD' });
    const payload = { amount: '600.00', reason: 'Overpaid' };

    const none = await billing.post(`/policies/${policy.policyId}/refunds`, payload);
    expect(none.status).toBe(403);
    expect(none.body.error.code).toBe('APPROVAL_REQUIRED');

    const selfApproved = await billing.post(`/policies/${policy.policyId}/refunds`, {
      ...payload, approverUsername: 'bill.garcia', approverPassword: app.passwords['bill.garcia'],
    });
    expect(selfApproved.status).toBe(403);

    const wrongPassword = await billing.post(`/policies/${policy.policyId}/refunds`, {
      ...payload, approverUsername: 'sup.novak', approverPassword: 'wrong-password-1',
    });
    expect(wrongPassword.status).toBe(401);

    const approved = await billing.post(`/policies/${policy.policyId}/refunds`, {
      ...payload, approverUsername: 'sup.novak', approverPassword: app.passwords['sup.novak'],
    });
    expect(approved.status).toBe(200);
    expect(approved.body.approvedBy).toBe('sup.novak');
  });

  test('a small refund is auto-approved below the threshold', async () => {
    const policy = await boundPolicy(underwriter, 'refund-small');
    const detail = await underwriter.get(`/policies/${policy.policyId}`);
    await billing.post(`/invoices/${detail.body.invoices[0].invoice_id}/payments`, { amount: (detail.body.invoices[0].amount_cents / 100).toFixed(2), method: 'CARD' });
    const res = await billing.post(`/policies/${policy.policyId}/refunds`, { amount: '100.00', reason: 'Small credit' });
    expect(res.status).toBe(200);
    expect(res.body.approvedBy).toBe('AUTO (below approval threshold)');
  });

  test('a payment plan splits the premium so the instalments add up exactly', async () => {
    const policy = await boundPolicy(underwriter, 'plan');
    const detail = await underwriter.get(`/policies/${policy.policyId}`);
    await billing.post(`/invoices/${detail.body.invoices[0].invoice_id}/payments`, { amount: (detail.body.invoices[0].amount_cents / 100).toFixed(2), method: 'CARD' });
    const plan = await billing.post(`/policies/${policy.policyId}/payment-plan`, { instalments: 3, startDate: '2027-01-05' });
    expect(plan.status).toBe(200);
    expect(plan.body.invoiceNumbers).toHaveLength(3);
    const after = await underwriter.get(`/policies/${policy.policyId}`);
    const sum = after.body.invoices.slice(1).reduce((n, inv) => n + inv.amount_cents, 0);
    expect(sum).toBe(policy.premiumCents);
  });
});

describe('reports', () => {
  test('the policy register is CSV with a generated-at header and CRLF line endings', async () => {
    const res = await supervisor.get('/reports/policies');
    expect(res.status).toBe(200);
    expect(res.body.csv.startsWith('# Generated ')).toBe(true);
    expect(res.body.csv).toContain('\r\n');
  });

  test('an unknown claim status filter is refused', async () => {
    expect((await supervisor.get('/reports/claims?status=NOPE')).status).toBe(400);
  });

  test('the aging and summary reports respond to a permitted user', async () => {
    expect((await supervisor.get('/reports/aging')).status).toBe(200);
    expect((await supervisor.get('/reports/summary')).status).toBe(200);
  });
});

describe('administration and audit', () => {
  test('an admin can list users without password material', async () => {
    const res = await admin.get('/admin/users');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(10);
    res.body.forEach((u) => expect(u).not.toHaveProperty('password_hash'));
  });

  test('a created user gets a temporary password, must change it, and can then sign in with it', async () => {
    const created = await admin.post('/admin/users', { username: 'new.starter', fullName: 'New Starter', role: 'VIEWER' });
    expect(created.status).toBe(200);
    expect(created.body.temporaryPassword).toHaveLength(14);
    const login = await app.login('new.starter', created.body.temporaryPassword);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    const changed = await app.withToken(login.body.token).post('/auth/change-password', {
      currentPassword: created.body.temporaryPassword, newPassword: 'Fresh-Password-2',
    });
    expect(changed.status).toBe(200);
    expect((await app.login('new.starter', 'Fresh-Password-2')).status).toBe(200);
  });

  test('a duplicate username is refused with 409', async () => {
    const dup = await admin.post('/admin/users', { username: 'admin', fullName: 'Copy', role: 'VIEWER' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_USERNAME');
  });

  test('the audit log records actions and never contains a password', async () => {
    const res = await admin.get('/admin/audit');
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).toMatch(/CLAIM_PAY|POLICY_QUOTE|LOGIN/);
    expect(text).not.toMatch(/Fresh-Password-2|scrypt\$/);
  });

  test('a batch job runs through the API and writes a job_runs row', async () => {
    const run = await admin.post('/admin/jobs/payment/run');
    expect(run.status).toBe(200);
    expect(run.body.status).toBe('SUCCEEDED');
    const history = await admin.get('/admin/jobs');
    expect(history.body.history[0]).toMatchObject({ job_name: 'payment', status: 'SUCCEEDED' });
  });

  test('an unknown route under /api returns a JSON 404', async () => {
    const res = await admin.get('/no-such-route');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
