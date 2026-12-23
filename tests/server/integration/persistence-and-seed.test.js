'use strict';

const path = require('path');
const { createTestApp } = require('../helpers');
const { openDemoDatabase, resetDemoDatabase, RESET_PHRASE, DEMO_TITLE } = require('../../../server/db/init');
const { Database } = require('../../../server/db/database');
const { seedDemoData } = require('../../../server/db/seed');

const TARGET = { customers: 100, policies: 150, users: 10 };

describe('seed data', () => {
  let app;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  test('the seed produces at least the target volumes', async () => {
    const count = async (table) => (await app.db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n;
    expect(await count('customers')).toBeGreaterThanOrEqual(TARGET.customers);
    expect(await count('policies')).toBeGreaterThanOrEqual(TARGET.policies);
    expect(await count('users')).toBe(TARGET.users);
    const operational = (await count('invoices')) + (await count('payments')) + (await count('claims'))
      + (await count('claim_activity')) + (await count('policy_events')) + (await count('refunds'));
    expect(operational).toBeGreaterThanOrEqual(500);
  });

  test('every seeded user has a password set and a known role', async () => {
    const rows = await app.db.all('SELECT u.username, u.role_code, u.password_hash FROM users u');
    expect(rows).toHaveLength(10);
    rows.forEach((u) => {
      expect(u.password_hash.startsWith('scrypt$')).toBe(true);
      expect(Object.keys(app.passwords)).toContain(u.username);
    });
  });

  test('money is stored as integers and invoices never over-pay', async () => {
    const bad = await app.db.get('SELECT COUNT(*) AS n FROM invoices WHERE paid_cents > amount_cents OR typeof(amount_cents) <> ?', ['integer']);
    expect(bad.n).toBe(0);
    const fractional = await app.db.get('SELECT COUNT(*) AS n FROM policies WHERE typeof(premium_cents) <> ?', ['integer']);
    expect(fractional.n).toBe(0);
  });

  test('every policy references a customer and a property that belong together', async () => {
    const orphans = await app.db.get(`SELECT COUNT(*) AS n FROM policies p
      JOIN properties pr ON pr.property_id = p.property_id
      WHERE pr.customer_id <> p.customer_id`);
    expect(orphans.n).toBe(0);
  });

  test('every claim sits inside a policy term and its paid total equals the payments', async () => {
    const outside = await app.db.get(`SELECT COUNT(*) AS n FROM claims c JOIN policies p ON p.policy_id = c.policy_id
      WHERE c.loss_date < p.term_start OR c.loss_date > p.term_end`);
    expect(outside.n).toBe(0);
    const mismatch = await app.db.get(`SELECT COUNT(*) AS n FROM claims c
      WHERE c.paid_cents <> COALESCE((SELECT SUM(amount_cents) FROM claim_payments cp WHERE cp.claim_id = c.claim_id), 0)`);
    expect(mismatch.n).toBe(0);
  });

  test('the schema rejects an invalid enumerated value at the database level', async () => {
    await expect(app.db.run("UPDATE policies SET status = 'NONSENSE' WHERE policy_id = 1")).rejects.toThrow(/CHECK constraint/);
  });

  test('foreign keys are enforced', async () => {
    await expect(app.db.run("INSERT INTO properties (customer_id, address_line, city, postcode, construction_type, year_built, flood_zone) VALUES (999999, 'x', 'y', 'Z', 'BRICK', 2000, 'LOW')"))
      .rejects.toThrow(/FOREIGN KEY/);
  });

  test('seeding a database that already holds users is refused', async () => {
    await expect(seedDemoData(app.db)).rejects.toThrow('Refusing to seed');
  });
});

describe('demo guard', () => {
  let dir;
  beforeEach(() => {
    dir = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'pi-guard-'));
  });
  afterEach(() => {
    require('fs').rmSync(dir, { recursive: true, force: true });
  });

  test('an unrelated SQLite file is refused and left untouched', async () => {
    const file = path.join(dir, 'other-demo.sqlite');
    const other = new Database(file);
    await other.open();
    await other.exec('CREATE TABLE notes (id INTEGER)');
    await other.close();
    await expect(openDemoDatabase(file)).rejects.toThrow('not a demo database');
    expect(require('fs').existsSync(file)).toBe(true);
  });

  test('a database with the wrong title is refused on open', async () => {
    const file = path.join(dir, 'retitled-demo.sqlite');
    const db = await openDemoDatabase(file);
    await db.run("UPDATE app_config SET config_value = 'PRODUCTION' WHERE config_key = 'database_title'");
    await db.close();
    await expect(openDemoDatabase(file)).rejects.toThrow('not the labelled demo database');
  });

  test('reset refuses without the exact typed phrase and deletes nothing', async () => {
    const file = path.join(dir, 'guard-demo.sqlite');
    const db = await openDemoDatabase(file);
    await db.close();
    await expect(resetDemoDatabase(file, 'delete demo data')).rejects.toThrow('Reset cancelled');
    await expect(resetDemoDatabase(file, undefined)).rejects.toThrow('Reset cancelled');
    expect(require('fs').existsSync(file)).toBe(true);
  });

  test('reset refuses a file whose name does not say demo', async () => {
    const file = path.join(dir, 'customers.sqlite');
    const db = await openDemoDatabase(path.join(dir, 'x-demo.sqlite'));
    await db.close();
    require('fs').copyFileSync(path.join(dir, 'x-demo.sqlite'), file);
    await expect(resetDemoDatabase(file, RESET_PHRASE)).rejects.toThrow('must contain "demo"');
    expect(require('fs').existsSync(file)).toBe(true);
  });

  test('reset deletes a marked demo file when the phrase is right', async () => {
    const file = path.join(dir, 'reset-demo.sqlite');
    const db = await openDemoDatabase(file);
    await db.close();
    const result = await resetDemoDatabase(file, RESET_PHRASE);
    expect(result.deleted).toBe(file);
    expect(require('fs').existsSync(file)).toBe(false);
  });

  test('the marker constant matches the value written to new databases', async () => {
    const file = path.join(dir, 'marker-demo.sqlite');
    const db = await openDemoDatabase(file);
    const row = await db.get("SELECT config_value FROM app_config WHERE config_key = 'database_title'");
    await db.close();
    expect(row.config_value).toBe(DEMO_TITLE);
  });
});

describe('persistence and transactions', () => {
  test('data written before a restart is still there after the server is closed and reopened', async () => {
    const first = await createTestApp();
    const underwriter = await first.as('uw.lee');
    const created = await underwriter.post('/customers', { fullName: 'Persisted Person', email: 'persisted@example.com' });
    expect(created.status).toBe(200);
    const dbPath = first.dbPath;
    await first.handle.close();

    const reopened = await createTestApp({ dbPath, seed: false });
    try {
      const row = await reopened.db.get('SELECT full_name FROM customers WHERE customer_id = ?', [created.body.customerId]);
      expect(row.full_name).toBe('Persisted Person');
    } finally {
      await reopened.close();
    }
  });

  test('an injected failure inside a transaction leaves no partial rows', async () => {
    const app = await createTestApp({ seed: false });
    try {
      await expect(app.db.transaction(async (tx) => {
        await tx.run("INSERT INTO app_config (config_key, config_value) VALUES ('probe', 'one')");
        throw new Error('injected failure');
      })).rejects.toThrow('injected failure');
      const row = await app.db.get("SELECT COUNT(*) AS n FROM app_config WHERE config_key = 'probe'");
      expect(row.n).toBe(0);
    } finally {
      await app.close();
    }
  });

  test('concurrent transactions are serialised and both commit', async () => {
    const app = await createTestApp({ seed: false });
    try {
      await Promise.all([1, 2, 3, 4].map((n) => app.db.transaction(async (tx) => {
        await tx.run('INSERT INTO app_config (config_key, config_value) VALUES (?, ?)', [`k${n}`, 'v']);
      })));
      const row = await app.db.get("SELECT COUNT(*) AS n FROM app_config WHERE config_key LIKE 'k%'");
      expect(row.n).toBe(4);
    } finally {
      await app.close();
    }
  });

  test('a failed claim payment leaves the claim, payments and reserve unchanged', async () => {
    const app = await createTestApp();
    try {
      const adjuster = await app.as('adj.morgan');
      const underwriter = await app.as('uw.lee');
      const quote = await underwriter.post('/customers', { fullName: 'Rollback Test' });
      const property = await underwriter.post(`/customers/${quote.body.customerId}/properties`, {
        addressLine: '1 Rollback Lane', city: 'Testford', postcode: 'RB1 1AA', constructionType: 'BRICK', yearBuilt: 2000, floodZone: 'LOW',
      });
      const policy = await underwriter.post('/policies/quote', {
        customerId: quote.body.customerId, propertyId: property.body.propertyId, sumInsured: '200000.00', deductible: '500.00', termStart: '2026-12-01',
      });
      const detail = await underwriter.get(`/policies/${policy.body.policyId}`);
      await underwriter.post(`/policies/${policy.body.policyId}/bind`, { version: detail.body.policy.version });
      const fnol = await adjuster.post('/claims', {
        policyId: policy.body.policyId, lossDate: '2026-12-10', reportedDate: '2026-12-11', cause: 'WATER', description: 'Rollback probe',
      });
      await adjuster.post(`/claims/${fnol.body.claimId}/assign`, { version: 1, adjusterUserId: 5 });
      await adjuster.post(`/claims/${fnol.body.claimId}/reserve`, { version: 2, amount: '10000.00' });
      const before = await adjuster.get(`/claims/${fnol.body.claimId}`);
      // 6,000.00 is within the reserve but at/above the 5,000.00 approval threshold, with no approver: refused inside the transaction.
      const refused = await adjuster.post(`/claims/${fnol.body.claimId}/payments`, { version: 3, amount: '6000.00', payee: 'X' });
      expect(refused.status).toBe(403);
      const after = await adjuster.get(`/claims/${fnol.body.claimId}`);
      expect(after.body.claim).toEqual(before.body.claim);
      expect(after.body.payments).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

test('openDemoDatabase is safe to call twice on the same file', async () => {
  const dir = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'pi-reopen-'));
  const file = path.join(dir, 'reopen-demo.sqlite');
  try {
    const first = await openDemoDatabase(file);
    await first.close();
    const second = await openDemoDatabase(file);
    const row = await second.get("SELECT COUNT(*) AS n FROM roles");
    expect(row.n).toBe(6);
    await second.close();
  } finally {
    require('fs').rmSync(dir, { recursive: true, force: true });
  }
});
