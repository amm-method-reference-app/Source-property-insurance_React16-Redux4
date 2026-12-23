'use strict';

const { createTestApp } = require('../helpers');

describe('batch jobs and their notifications', () => {
  let app;
  let jobs;
  let db;

  beforeAll(async () => {
    app = await createTestApp();
    jobs = app.handle.jobs;
    db = app.db;
  });

  afterAll(async () => {
    await app.close();
  });

  const userId = async (username) => (await db.get('SELECT user_id FROM users WHERE username = ?', [username])).user_id;
  const notificationsFor = (id, source) => db.all(
    'SELECT message FROM notifications WHERE user_id = ? AND source = ? ORDER BY notification_id',
    [id, source],
  );

  test('six jobs are registered, including the overdue task reminder', () => {
    const names = jobs.jobNames().map((j) => j.name);
    expect(names).toEqual(['renewal', 'expiration', 'fraud', 'payment', 'reserve', 'tasks']);
  });

  test('the tasks job reminds the assignee of an overdue open task once per day', async () => {
    const adj = await userId('adj.morgan');
    const inserted = await db.run(
      `INSERT INTO tasks (title, detail, assignee_id, due_date, status, created_by, created_at)
       VALUES ('Overdue test task', '', ?, '2026-12-01', 'OPEN', 'test', '2026-12-01T08:00:00.000Z')`,
      [adj],
    );
    const marker = `Task #${inserted.lastID} is overdue`;
    const count = async () => (await notificationsFor(adj, 'JOB_TASKS')).filter((n) => n.message.startsWith(marker)).length;
    expect(await count()).toBe(0);

    const first = await jobs.run('tasks', 'test');
    expect(first.status).toBe('SUCCEEDED');
    expect(first.message).toMatch(/task reminders sent/);
    expect(await count()).toBe(1);

    const second = await jobs.run('tasks', 'test');
    expect(second.status).toBe('SUCCEEDED');
    expect(await count()).toBe(1);
  });

  test('the tasks job ignores completed tasks and tasks not yet due', async () => {
    const uw = await userId('uw.lee');
    await db.run(
      `INSERT INTO tasks (title, detail, assignee_id, due_date, status, created_by, created_at, completed_at)
       VALUES ('Finished test task', '', ?, '2026-12-01', 'DONE', 'test', '2026-12-01T08:00:00.000Z', '2026-12-02T08:00:00.000Z')`,
      [uw],
    );
    await db.run(
      `INSERT INTO tasks (title, detail, assignee_id, due_date, status, created_by, created_at)
       VALUES ('Future test task', '', ?, '2027-06-01', 'OPEN', 'test', '2026-12-01T08:00:00.000Z')`,
      [uw],
    );
    await jobs.run('tasks', 'test');
    const reminders = await notificationsFor(uw, 'JOB_TASKS');
    expect(reminders.filter((r) => /Finished test task|Future test task/.test(r.message))).toHaveLength(0);
  });

  test('the fraud job notifies every active supervisor, once per claim per day', async () => {
    const claim = await db.get("SELECT claim_id, claim_no FROM claims WHERE status = 'OPEN' ORDER BY claim_id LIMIT 1");
    await db.run(
      "UPDATE claims SET status = 'FRAUD_REVIEW', fraud_flag = 1, updated_at = '2026-11-01T00:00:00.000Z' WHERE claim_id = ?",
      [claim.claim_id],
    );
    const sup = await userId('sup.novak');
    const before = (await notificationsFor(sup, 'JOB_FRAUD')).length;

    const first = await jobs.run('fraud', 'test');
    expect(first.status).toBe('SUCCEEDED');
    const after = await notificationsFor(sup, 'JOB_FRAUD');
    expect(after.length).toBe(before + 1);
    expect(after[after.length - 1].message).toContain(claim.claim_no);

    await jobs.run('fraud', 'test');
    expect((await notificationsFor(sup, 'JOB_FRAUD')).length).toBe(before + 1);
  });

  test('the reserve job notifies the assigned adjuster about a claim with no reserve', async () => {
    const adj = await userId('adj.khan');
    const claim = await db.get("SELECT claim_id, claim_no FROM claims WHERE status = 'OPEN' ORDER BY claim_id DESC LIMIT 1");
    await db.run(
      `UPDATE claims SET status = 'ASSIGNED', assigned_to = ?, reserve_cents = 0, paid_cents = 0,
              created_at = '2026-11-01T00:00:00.000Z' WHERE claim_id = ?`,
      [adj, claim.claim_id],
    );
    const count = async () => (await notificationsFor(adj, 'JOB_RESERVE')).filter((n) => n.message.includes(claim.claim_no)).length;
    expect(await count()).toBe(0);

    const result = await jobs.run('reserve', 'test');
    expect(result.status).toBe('SUCCEEDED');
    expect(await count()).toBe(1);

    await jobs.run('reserve', 'test');
    expect(await count()).toBe(1);
  });

  test('runAll runs all six jobs and records a job_runs row for each', async () => {
    const results = await jobs.runAll('test');
    expect(results.map((r) => r.job)).toEqual(['renewal', 'expiration', 'fraud', 'payment', 'reserve', 'tasks']);
    expect(results.every((r) => r.status === 'SUCCEEDED')).toBe(true);
    const rows = await db.all("SELECT DISTINCT job_name FROM job_runs WHERE requested_by = 'test'");
    expect(rows).toHaveLength(6);
  });

  test('the job list API shows the tasks job and the supervisor receives the reminder in the UI feed', async () => {
    const admin = await app.as('admin');
    const list = await admin.get('/admin/jobs');
    expect(list.status).toBe(200);
    expect(list.body.jobs.map((j) => j.name)).toContain('tasks');

    const supervisor = await app.as('sup.novak');
    const feed = await supervisor.get('/workflow/notifications');
    expect(feed.status).toBe(200);
    expect(feed.body.some((n) => n.source === 'JOB_FRAUD')).toBe(true);
  });

  test('an unknown job name is a 404 and writes no job_runs row', async () => {
    const admin = await app.as('admin');
    const before = (await db.get('SELECT COUNT(*) AS n FROM job_runs')).n;
    const res = await admin.post('/admin/jobs/nonexistent/run');
    expect(res.status).toBe(404);
    expect((await db.get('SELECT COUNT(*) AS n FROM job_runs')).n).toBe(before);
  });
});
