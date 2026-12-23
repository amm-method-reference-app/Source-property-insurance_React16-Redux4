'use strict';

const { createTestApp } = require('../helpers');

// Integration tests for the underwriting, reinsurance, documents, correspondence and workflow
// areas. Each test creates its own records, so the order of tests does not matter.
let app;
let admin;
let viewer;
let underwriter;
let adjuster;
let billing;
let supervisor;

beforeAll(async () => {
  app = await createTestApp();
  admin = await app.as('admin');
  viewer = await app.as('viewer.okafor');
  underwriter = await app.as('uw.lee');
  adjuster = await app.as('adj.morgan');
  billing = await app.as('bill.garcia');
  supervisor = await app.as('sup.novak');
});

afterAll(async () => {
  await app.close();
});

let counter = 0;
async function newCustomerWithProperty(client, props = {}) {
  counter += 1;
  const customer = await client.post('/customers', {
    fullName: `Area Customer ${counter}`,
    email: `area.${counter}@example.com`,
  });
  expect(customer.status).toBe(200);
  const property = await client.post(`/customers/${customer.body.customerId}/properties`, Object.assign({
    addressLine: `${counter} Area Road`,
    city: 'Areatown',
    postcode: `AR${counter} 1AA`,
    constructionType: 'BRICK',
    yearBuilt: 1995,
    floodZone: 'LOW',
  }, props));
  expect(property.status).toBe(200);
  return { customerId: customer.body.customerId, propertyId: property.body.propertyId };
}

const PDF_BYTES = Buffer.from('%PDF-1.4\n% synthetic test file\n', 'utf8');
const TEXT_BYTES = Buffer.from('Synthetic note for the test suite.\n', 'utf8');

describe('underwriting: moratoriums', () => {
  test('a moratorium blocks a new quote in its window and postcode, and lifting it allows the quote again', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, { postcode: 'MZ9 2QQ' });
    const created = await underwriter.post('/underwriting/moratoriums', {
      postcodePrefix: 'mz9', fromDate: '2026-12-01', toDate: '2026-12-31', reason: 'Test moratorium',
    });
    expect(created.status).toBe(200);
    const blocked = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '300000.00', deductible: '500.00', termStart: '2026-12-15',
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('MORATORIUM');
    expect(blocked.body.error.message).toContain('Test moratorium');

    const outsideWindow = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '300000.00', deductible: '500.00', termStart: '2027-02-01',
    });
    expect(outsideWindow.status).toBe(200);

    const lifted = await underwriter.post(`/underwriting/moratoriums/${created.body.moratoriumId}/lift`);
    expect(lifted.status).toBe(200);
    const afterLift = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '300000.00', deductible: '500.00', termStart: '2026-12-15',
    });
    expect(afterLift.status).toBe(200);
    const again = await underwriter.post(`/underwriting/moratoriums/${created.body.moratoriumId}/lift`);
    expect(again.status).toBe(409);
  });

  test('a flood-zone moratorium matches only that zone', async () => {
    const { customerId, propertyId } = await newCustomerWithProperty(underwriter, { floodZone: 'HIGH' });
    const created = await underwriter.post('/underwriting/moratoriums', {
      floodZone: 'HIGH', fromDate: '2026-12-01', toDate: '2026-12-31', reason: 'High flood pause',
    });
    expect(created.status).toBe(200);
    const low = await newCustomerWithProperty(underwriter, { floodZone: 'LOW' });
    const high = await underwriter.post('/policies/quote', {
      customerId, propertyId, sumInsured: '300000.00', deductible: '500.00', termStart: '2026-12-10',
    });
    expect(high.body.error.code).toBe('MORATORIUM');
    const other = await underwriter.post('/policies/quote', {
      customerId: low.customerId, propertyId: low.propertyId, sumInsured: '300000.00', deductible: '500.00', termStart: '2026-12-10',
    });
    expect(other.status).toBe(200);
  });

  test('a moratorium needs a prefix or zone, and dates in order', async () => {
    const none = await underwriter.post('/underwriting/moratoriums', { fromDate: '2026-12-01', toDate: '2026-12-31', reason: 'x' });
    expect(none.status).toBe(422);
    const reversed = await underwriter.post('/underwriting/moratoriums', {
      floodZone: 'LOW', fromDate: '2026-12-31', toDate: '2026-12-01', reason: 'x',
    });
    expect(reversed.status).toBe(422);
  });

  test('viewers can read moratoriums but cannot create or lift them', async () => {
    expect((await viewer.get('/underwriting/moratoriums')).status).toBe(200);
    const denied = await viewer.post('/underwriting/moratoriums', {
      floodZone: 'LOW', fromDate: '2026-12-01', toDate: '2026-12-31', reason: 'x',
    });
    expect(denied.status).toBe(403);
    expect((await billing.post('/underwriting/moratoriums', { floodZone: 'LOW', fromDate: '2026-12-01', toDate: '2026-12-31', reason: 'x' })).status).toBe(403);
  });
});

describe('underwriting: rating factors', () => {
  test('changing a construction factor changes the premium on the next quote, and it can be restored', async () => {
    const { propertyId } = await newCustomerWithProperty(underwriter, { constructionType: 'BRICK' });
    const rate = () => underwriter.post('/policies/rate', { propertyId, sumInsured: '400000.00', deductible: '500.00', termStart: '2026-12-01' });
    const before = await rate();
    expect(before.status).toBe(200);
    const factors = await underwriter.get('/underwriting/rating');
    const brick = factors.body.find((f) => f.factor_type === 'CONSTRUCTION' && f.factor_key === 'BRICK');
    expect(brick).toBeDefined();

    const raised = await underwriter.put('/underwriting/rating/CONSTRUCTION/BRICK', { basisPoints: brick.basis_points * 2 });
    expect(raised.status).toBe(200);
    const after = await rate();
    expect(after.body.premiumCents).toBeGreaterThan(before.body.premiumCents);

    await underwriter.put('/underwriting/rating/CONSTRUCTION/BRICK', { basisPoints: brick.basis_points });
    const restored = await rate();
    expect(restored.body.premiumCents).toBe(before.body.premiumCents);
  });

  test('rating factors are validated and only rating.manage holders can change them', async () => {
    expect((await underwriter.put('/underwriting/rating/CONSTRUCTION/BRICK', { basisPoints: 0 })).status).toBe(400);
    expect((await underwriter.put('/underwriting/rating/CONSTRUCTION/NOPE', { basisPoints: 10 })).status).toBe(400);
    expect((await underwriter.put('/underwriting/rating/SOMETHING/BRICK', { basisPoints: 10 })).status).toBe(400);
    expect((await adjuster.put('/underwriting/rating/CONSTRUCTION/BRICK', { basisPoints: 10 })).status).toBe(403);
  });

  test('the referral queue lists referred quotes to underwriters only', async () => {
    const queue = await underwriter.get('/underwriting/referrals');
    expect(queue.status).toBe(200);
    expect(queue.body.every((row) => row.policy_no.startsWith('POL'))).toBe(true);
    expect((await adjuster.get('/underwriting/referrals')).status).toBe(403);
  });
});

describe('reinsurance: treaties and cessions', () => {
  test('a treaty is created with its cession and the report shows zero ceded premium for an empty term', async () => {
    const created = await supervisor.post('/reinsurance/treaties', {
      treatyCode: 'tst-2040', name: 'Test future treaty', reinsurer: 'Test Re', cessionPercent: 25.5,
      limit: '1000000.00', termStart: '2040-01-01', termEnd: '2040-12-31',
    });
    expect(created.status).toBe(200);
    const report = await supervisor.get('/reinsurance/cessions');
    const row = report.body.rows.find((r) => r.treaty_code === 'TST-2040');
    expect(row).toMatchObject({ cession_percent: 25.5, policies: 0, ceded_premium_cents: 0, ceded_sum_cents: 0 });
    expect(report.body.csv).toContain('Treaty,Reinsurer,Cession %,Policies');
    expect(report.body.csv).toContain('TST-2040');
  });

  test('ceded premium on the quota share equals the cession of each overlapping bound policy', async () => {
    const report = await supervisor.get('/reinsurance/cessions');
    const seeded = report.body.rows.find((r) => r.treaty_code === 'QS-2026');
    const treaty = await app.db.get("SELECT * FROM treaties WHERE treaty_code = 'QS-2026'");
    const policies = await app.db.all(
      "SELECT sum_insured_cents, premium_cents FROM policies WHERE status = 'BOUND' AND term_start <= ? AND term_end >= ?",
      [treaty.term_end, treaty.term_start],
    );
    const expectedPremium = policies.reduce((sum, p) => sum + Math.round((p.premium_cents * treaty.cession_bp) / 10000), 0);
    expect(seeded.policies).toBe(policies.length);
    expect(seeded.ceded_premium_cents).toBe(expectedPremium);
  });

  test('duplicate codes, bad percentages and reversed terms are refused; viewers cannot manage treaties', async () => {
    const base = { name: 'Dup', reinsurer: 'Re', cessionPercent: 10, limit: '1000.00', termStart: '2041-01-01', termEnd: '2041-12-31' };
    expect((await supervisor.post('/reinsurance/treaties', Object.assign({ treatyCode: 'QS-2026' }, base))).status).toBe(409);
    expect((await supervisor.post('/reinsurance/treaties', Object.assign({ treatyCode: 'DUP-41' }, base, { cessionPercent: 0 }))).status).toBe(422);
    expect((await supervisor.post('/reinsurance/treaties', Object.assign({ treatyCode: 'DUP-42' }, base, { termEnd: '2040-01-01' }))).status).toBe(422);
    expect((await viewer.post('/reinsurance/treaties', Object.assign({ treatyCode: 'DUP-43' }, base))).status).toBe(403);
  });
});

describe('documents', () => {
  test('a text document uploads, lists by customer, and downloads with its checksum intact', async () => {
    const { customerId } = await newCustomerWithProperty(adjuster);
    const uploaded = await adjuster.post('/documents', {
      title: 'Test note', fileName: 'test-note.txt', contentType: 'text/plain',
      contentBase64: TEXT_BYTES.toString('base64'), customerId,
    });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.documentNo).toMatch(/^DOC\d{6}$/);
    expect(uploaded.body.sha256).toMatch(/^[a-f0-9]{64}$/);

    const list = await adjuster.get(`/documents?customerId=${customerId}`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).not.toHaveProperty('content_b64');

    const download = await adjuster.get(`/documents/${uploaded.body.documentId}/content`);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.headers['content-type']).toContain('text/plain');
    expect(download.text).toBe(TEXT_BYTES.toString('utf8'));
  });

  test('uploads are refused when the bytes do not match the declared type, the name is unsafe, or there is no owner', async () => {
    const { customerId } = await newCustomerWithProperty(adjuster);
    const mismatch = await adjuster.post('/documents', {
      title: 'Fake PDF', fileName: 'fake.pdf', contentType: 'application/pdf',
      contentBase64: TEXT_BYTES.toString('base64'), customerId,
    });
    expect(mismatch.status).toBe(422);
    const badName = await adjuster.post('/documents', {
      title: 'Path', fileName: '../../etc/passwd', contentType: 'text/plain',
      contentBase64: TEXT_BYTES.toString('base64'), customerId,
    });
    expect(badName.status).toBe(422);
    const noOwner = await adjuster.post('/documents', {
      title: 'Orphan', fileName: 'orphan.txt', contentType: 'text/plain', contentBase64: TEXT_BYTES.toString('base64'),
    });
    expect(noOwner.status).toBe(422);
  });

  test('files over 2 MB are refused with 413 and the body limit does not produce a 500', async () => {
    const { customerId } = await newCustomerWithProperty(adjuster);
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
    const tooBig = await adjuster.post('/documents', {
      title: 'Big', fileName: 'big.txt', contentType: 'text/plain', contentBase64: big.toString('base64'), customerId,
    });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });

  test('a stored document whose bytes no longer match the recorded digest is reported, not served', async () => {
    const { customerId } = await newCustomerWithProperty(adjuster);
    const uploaded = await adjuster.post('/documents', {
      title: 'Tamper', fileName: 'tamper.txt', contentType: 'text/plain', contentBase64: TEXT_BYTES.toString('base64'), customerId,
    });
    await app.db.run('UPDATE documents SET content_b64 = ? WHERE document_id = ?',
      [Buffer.from('changed').toString('base64'), uploaded.body.documentId]);
    const res = await adjuster.get(`/documents/${uploaded.body.documentId}/content`);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTEGRITY');
  });

  test('listing needs a scope and billing clerks cannot upload', async () => {
    expect((await adjuster.get('/documents')).status).toBe(422);
    const { customerId } = await newCustomerWithProperty(adjuster);
    const denied = await billing.post('/documents', {
      title: 'x', fileName: 'x.txt', contentType: 'text/plain', contentBase64: TEXT_BYTES.toString('base64'), customerId,
    });
    expect(denied.status).toBe(403);
  });
});

describe('correspondence', () => {
  test('a letter is drafted from a template with policy values, then sent once', async () => {
    const { policyId, policyNo } = await boundPolicyFor(underwriter);
    const draft = await adjuster.post('/correspondence', { templateCode: 'COVER_CONFIRMATION', policyId });
    expect(draft.status).toBe(200);
    expect(draft.body.status).toBe('DRAFT');
    expect(draft.body.body).toContain(policyNo);
    expect(draft.body.body).not.toContain('{{');

    const sent = await adjuster.post(`/correspondence/${draft.body.correspondenceId}/send`);
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('SENT');
    expect(sent.body.sentAt).toBeTruthy();
    expect((await adjuster.post(`/correspondence/${draft.body.correspondenceId}/send`)).status).toBe(409);

    const letters = await adjuster.get(`/correspondence?policyId=${policyId}`);
    expect(letters.body.map((l) => l.status)).toContain('SENT');
  });

  test('unknown templates and policies are refused, and viewers cannot draft', async () => {
    const { policyId } = await boundPolicyFor(underwriter);
    expect((await adjuster.post('/correspondence', { templateCode: 'NOPE', policyId })).status).toBe(404);
    expect((await adjuster.post('/correspondence', { templateCode: 'PAYMENT_REMINDER', policyId: 999999 })).status).toBe(404);
    expect((await viewer.post('/correspondence', { templateCode: 'PAYMENT_REMINDER', policyId })).status).toBe(403);
    const templates = await viewer.get('/correspondence/templates');
    expect(templates.body.length).toBeGreaterThanOrEqual(4);
  });
});

/** Creates a quote and binds it so a letter can refer to a real policy. */
async function boundPolicyFor(client) {
  const { customerId, propertyId } = await newCustomerWithProperty(client);
  const quote = await client.post('/policies/quote', {
    customerId, propertyId, sumInsured: '250000.00', deductible: '500.00', termStart: '2026-12-01',
  });
  expect(quote.status).toBe(200);
  const detail = await client.get(`/policies/${quote.body.policyId}`);
  const bound = await client.post(`/policies/${quote.body.policyId}/bind`, { version: detail.body.policy.version });
  expect(bound.status).toBe(200);
  return { policyId: quote.body.policyId, policyNo: quote.body.policyNo };
}

describe('workflow: tasks, diary and notifications', () => {
  test('a task is assigned, the assignee is notified, and only the assignee can complete it', async () => {
    const assignees = await underwriter.get('/workflow/assignees');
    const morganRow = assignees.body.find((a) => a.username === 'adj.morgan');
    const created = await underwriter.post('/workflow/tasks', {
      title: 'Test follow-up', detail: 'Check the survey', assigneeUserId: morganRow.user_id, dueDate: '2026-12-30',
      entityType: 'CLAIM', entityRef: 'CLM000001',
    });
    expect(created.status).toBe(200);

    const mine = await adjuster.get('/workflow/tasks');
    expect(mine.body.some((t) => t.title === 'Test follow-up')).toBe(true);
    const notes = await adjuster.get('/workflow/notifications');
    expect(notes.body.some((n) => n.message.includes('Test follow-up') && n.read_at === null)).toBe(true);

    const notWho = await underwriter.post(`/workflow/tasks/${created.body.taskId}/complete`);
    expect(notWho.status).toBe(422);

    const done = await adjuster.post(`/workflow/tasks/${created.body.taskId}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('DONE');
    expect((await adjuster.post(`/workflow/tasks/${created.body.taskId}/complete`)).status).toBe(409);
  });

  test('a user cannot see or mark another user’s notification as read', async () => {
    const mine = await adjuster.get('/workflow/notifications');
    const first = mine.body[0];
    expect(first).toBeDefined();
    const res = await underwriter.post(`/workflow/notifications/${first.notification_id}/read`);
    expect(res.status).toBe(404);
    const own = await adjuster.post(`/workflow/notifications/${first.notification_id}/read`);
    expect(own.status).toBe(200);
    expect(own.body.readAt).toBeTruthy();
  });

  test('diary entries need a follow-up that is not in the past, and are listed per entity', async () => {
    const past = await adjuster.post('/workflow/diary', {
      entityType: 'CLAIM', entityRef: 'CLM000001', note: 'Too late', followUpDate: '2026-01-01',
    });
    expect(past.status).toBe(422);
    const ok = await adjuster.post('/workflow/diary', {
      entityType: 'CLAIM', entityRef: 'CLM000001', note: 'Called repairer', followUpDate: '2027-01-15',
    });
    expect(ok.status).toBe(200);
    const list = await adjuster.get('/workflow/diary?entityType=CLAIM&entityRef=CLM000001');
    expect(list.body.some((d) => d.note === 'Called repairer')).toBe(true);
  });

  test('the viewer role has no workflow access, and task lists are limited to the signed-in user', async () => {
    expect((await viewer.get('/workflow/tasks')).status).toBe(403);
    const adjusterTasks = await adjuster.get('/workflow/tasks?status=DONE');
    expect(adjusterTasks.status).toBe(200);
    expect(adjusterTasks.body.every((t) => t.assignee_username === 'adj.morgan')).toBe(true);
    const adminTasks = await admin.get('/workflow/tasks?status=OPEN');
    expect(adminTasks.status).toBe(200);
    expect(adminTasks.body.some((t) => t.assignee_username !== 'admin')).toBe(true);
  });

  test('the seeded demo data is visible in each new area', async () => {
    const moratoriums = await supervisor.get('/underwriting/moratoriums');
    expect(moratoriums.body.length).toBeGreaterThanOrEqual(3);
    const treaties = await supervisor.get('/reinsurance/treaties');
    expect(treaties.body.map((t) => t.treaty_code)).toEqual(expect.arrayContaining(['QS-2026', 'XL-2027']));
    const docs = await adjuster.get('/documents?customerId=1');
    expect(docs.status).toBe(200);
    const notes = await adjuster.get('/workflow/notifications');
    expect(notes.body.length).toBeGreaterThan(0);
  });
});
