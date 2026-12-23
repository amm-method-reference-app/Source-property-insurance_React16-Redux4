'use strict';

const { AppError } = require('../errors');
const { todayIso, nowIso, addDays } = require('../domain/dates');

const JOB_ACTOR = (name) => ({
  username: `job:${name}`,
  userId: null,
  permissions: ['policy.write', 'billing.write', 'billing.approve', 'claim.approve', 'claim.write'],
});

/** Renewal quotes for bound policies whose term ends inside the renewal window. */
async function renewalJob(ctx) {
  const today = todayIso(ctx.clock);
  const until = addDays(today, ctx.config.renewalWindowDays);
  const candidates = await ctx.db.all(
    "SELECT policy_id FROM policies WHERE status = 'BOUND' AND term_end >= ? AND term_end <= ? ORDER BY policy_id",
    [today, until],
  );
  let created = 0;
  let skipped = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      await ctx.services.policies.renew(JOB_ACTOR('renewal'), candidates[i].policy_id);
      created += 1;
    } catch (err) {
      // A renewal that already exists or an out-of-window policy is expected on a re-run.
      if (!(err instanceof AppError)) throw err;
      skipped += 1;
    }
  }
  return { processed: candidates.length, message: `${created} renewal quotes created, ${skipped} skipped` };
}

/** Bound policies whose term has ended become EXPIRED, one transaction per policy. */
async function expirationJob(ctx) {
  const today = todayIso(ctx.clock);
  const due = await ctx.db.all(
    "SELECT policy_id, policy_no, version FROM policies WHERE status = 'BOUND' AND term_end < ? ORDER BY policy_id",
    [today],
  );
  for (let i = 0; i < due.length; i += 1) {
    const p = due[i];
    await ctx.db.transaction(async (tx) => {
      const result = await tx.run(
        "UPDATE policies SET status = 'EXPIRED', version = version + 1, updated_at = ? WHERE policy_id = ? AND status = 'BOUND' AND version = ?",
        [nowIso(ctx.clock), p.policy_id, p.version],
      );
      if (result.changes === 1) {
        await tx.run(
          "INSERT INTO policy_events (policy_id, event_type, detail, actor, created_at) VALUES (?, 'EXPIRED', 'Term ended', ?, ?)",
          [p.policy_id, 'job:expiration', nowIso(ctx.clock)],
        );
        await tx.run(
          "INSERT INTO audit_log (occurred_at, actor, action, entity_type, entity_id, outcome, detail) VALUES (?, 'job:expiration', 'POLICY_EXPIRED', 'POLICY', ?, 'SUCCESS', '')",
          [nowIso(ctx.clock), p.policy_no],
        );
      }
    });
  }
  return { processed: due.length, message: `${due.length} policies expired` };
}

/** Claims held in fraud review for more than seven days get one escalation note per day. */
async function fraudJob(ctx) {
  const cutoff = addDays(todayIso(ctx.clock), -7);
  const stale = await ctx.db.all(
    "SELECT claim_id, claim_no FROM claims WHERE status = 'FRAUD_REVIEW' AND updated_at < ? ORDER BY claim_id",
    [`${cutoff}T00:00:00.000Z`],
  );
  let escalated = 0;
  for (let i = 0; i < stale.length; i += 1) {
    const c = stale[i];
    await ctx.db.transaction(async (tx) => {
      const today = todayIso(ctx.clock);
      const existing = await tx.get(
        "SELECT activity_id FROM claim_activity WHERE claim_id = ? AND activity_type = 'FRAUD_ESCALATION' AND created_at LIKE ?",
        [c.claim_id, `${today}%`],
      );
      if (!existing) {
        await tx.run(
          "INSERT INTO claim_activity (claim_id, activity_type, note, actor, created_at) VALUES (?, 'FRAUD_ESCALATION', 'Fraud review open more than 7 days; supervisor attention required', 'job:fraud', ?)",
          [c.claim_id, nowIso(ctx.clock)],
        );
        const supervisors = await tx.all("SELECT user_id FROM users WHERE role_code = 'SUPERVISOR' AND is_active = 1 ORDER BY user_id");
        for (let s = 0; s < supervisors.length; s += 1) {
          await ctx.services.workflow.notify(tx, supervisors[s].user_id, `Claim ${c.claim_no} has been in fraud review for more than 7 days`, 'JOB_FRAUD');
        }
        escalated += 1;
      }
    });
  }
  return { processed: stale.length, message: `${escalated} escalations recorded` };
}

/** Marks due, unpaid invoices OVERDUE through the billing service so the rule lives in one place. */
async function paymentJob(ctx) {
  const result = await ctx.services.billing.markOverdue(JOB_ACTOR('payment'));
  return { processed: result.invoicesMarked, message: `${result.invoicesMarked} invoices marked overdue` };
}

/** Open claims with no reserve after 14 days get a reserve-review task note (once per day). */
async function reserveJob(ctx) {
  const cutoff = addDays(todayIso(ctx.clock), -14);
  const rows = await ctx.db.all(
    "SELECT claim_id, claim_no, assigned_to FROM claims WHERE status IN ('OPEN','ASSIGNED') AND reserve_cents = 0 AND created_at < ?",
    [`${cutoff}T00:00:00.000Z`],
  );
  let flagged = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const claimId = rows[i].claim_id;
    await ctx.db.transaction(async (tx) => {
      const today = todayIso(ctx.clock);
      const existing = await tx.get(
        "SELECT activity_id FROM claim_activity WHERE claim_id = ? AND activity_type = 'RESERVE_REVIEW' AND created_at LIKE ?",
        [claimId, `${today}%`],
      );
      if (!existing) {
        await tx.run(
          "INSERT INTO claim_activity (claim_id, activity_type, note, actor, created_at) VALUES (?, 'RESERVE_REVIEW', 'No reserve set after 14 days; reserve review required', 'job:reserve', ?)",
          [claimId, nowIso(ctx.clock)],
        );
        if (rows[i].assigned_to) {
          await ctx.services.workflow.notify(tx, rows[i].assigned_to, `Claim ${rows[i].claim_no} has no reserve after 14 days`, 'JOB_RESERVE');
        }
        flagged += 1;
      }
    });
  }
  return { processed: rows.length, message: `${flagged} reserve reviews recorded` };
}

/** Open tasks past their due date remind the assignee, at most one notification per task per day. */
async function taskReminderJob(ctx) {
  const today = todayIso(ctx.clock);
  const overdue = await ctx.db.all(
    "SELECT task_id, title, assignee_id, due_date FROM tasks WHERE status = 'OPEN' AND due_date < ? ORDER BY task_id",
    [today],
  );
  let reminded = 0;
  for (let i = 0; i < overdue.length; i += 1) {
    const t = overdue[i];
    const marker = `Task #${t.task_id} is overdue`;
    await ctx.db.transaction(async (tx) => {
      const existing = await tx.get(
        "SELECT notification_id FROM notifications WHERE user_id = ? AND source = 'JOB_TASKS' AND message LIKE ? AND created_at LIKE ?",
        [t.assignee_id, `${marker}%`, `${today}%`],
      );
      if (!existing) {
        await ctx.services.workflow.notify(tx, t.assignee_id, `${marker}: ${t.title} (due ${t.due_date})`, 'JOB_TASKS');
        reminded += 1;
      }
    });
  }
  return { processed: overdue.length, message: `${reminded} task reminders sent` };
}

const JOBS = {
  renewal: { title: 'Renewal quotes', run: renewalJob },
  expiration: { title: 'Policy expiration', run: expirationJob },
  fraud: { title: 'Fraud review escalation', run: fraudJob },
  payment: { title: 'Overdue invoices', run: paymentJob },
  reserve: { title: 'Reserve review', run: reserveJob },
  tasks: { title: 'Overdue task reminders', run: taskReminderJob },
};

/**
 * Runs batch jobs one at a time. Every run writes a job_runs row (RUNNING, then SUCCEEDED or
 * FAILED) so the operator can see history and failures. A timer can run all jobs on an interval.
 */
function createJobRunner({ db, config, clock, logger, services }) {
  let busy = false;
  let timer = null;

  async function run(name, requestedBy) {
    const job = JOBS[name];
    if (!job) throw new AppError(404, 'NOT_FOUND', `Unknown job "${name}"`);
    if (busy) throw new AppError(409, 'JOB_BUSY', 'Another batch job is already running');
    busy = true;
    const startedAt = nowIso(clock);
    const started = await db.run(
      "INSERT INTO job_runs (job_name, requested_by, started_at, status) VALUES (?, ?, ?, 'RUNNING')",
      [name, requestedBy, startedAt],
    );
    logger.info('job started', { job: name, requestedBy, runId: started.lastID });
    try {
      const outcome = await job.run({ db, config, clock, services });
      await db.run(
        "UPDATE job_runs SET status = 'SUCCEEDED', finished_at = ?, records_processed = ?, message = ? WHERE run_id = ?",
        [nowIso(clock), outcome.processed, outcome.message, started.lastID],
      );
      logger.info('job finished', { job: name, runId: started.lastID, processed: outcome.processed });
      return { runId: started.lastID, job: name, status: 'SUCCEEDED', recordsProcessed: outcome.processed, message: outcome.message };
    } catch (err) {
      await db.run(
        "UPDATE job_runs SET status = 'FAILED', finished_at = ?, message = ? WHERE run_id = ?",
        [nowIso(clock), String(err.message).slice(0, 300), started.lastID],
      );
      logger.error('job failed', { job: name, runId: started.lastID, error: err.message });
      return { runId: started.lastID, job: name, status: 'FAILED', recordsProcessed: 0, message: err.message };
    } finally {
      busy = false;
    }
  }

  return {
    run,
    jobNames: () => Object.keys(JOBS).map((name) => ({ name, title: JOBS[name].title })),
    isBusy: () => busy,
    /** Runs every job in a fixed order; one failing job does not stop the rest. */
    async runAll(requestedBy) {
      const results = [];
      const names = Object.keys(JOBS);
      for (let i = 0; i < names.length; i += 1) {
        results.push(await run(names[i], requestedBy));
      }
      return results;
    },
    startScheduler() {
      if (!config.jobsEnabled || timer) return;
      timer = setInterval(() => {
        if (busy) return;
        this.runAll('scheduler').catch((err) => logger.error('scheduler run failed', { error: err.message }));
      }, config.jobIntervalMinutes * 60000);
      if (timer.unref) timer.unref();
    },
    stopScheduler() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = { createJobRunner, JOBS, JOB_ACTOR };
