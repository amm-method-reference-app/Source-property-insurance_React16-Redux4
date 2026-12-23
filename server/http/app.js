'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const { AppError } = require('../errors');

const API_PREFIX = '/api';

function bearerToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(header);
  return match ? match[1].toLowerCase() : null;
}

/** Middleware: resolves the bearer token to a user, or rejects with 401. */
function requireSession(services) {
  return async (req, res, next) => {
    try {
      req.actor = await services.auth.authenticate(bearerToken(req));
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Wraps an async handler so rejected promises reach the error middleware. */
function wrap(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).then((body) => {
    if (body === undefined) res.status(204).end();
    else res.json(body);
  }, next);
}

function createApp({ services, jobs, config, logger, db, clock }) {
  const app = express();
  app.disable('x-powered-by');
  // Only the upload route accepts a large body (2 MiB file as base64); everything else stays at 64 KB.
  app.use(`${API_PREFIX}/documents`, express.json({ limit: '3mb' }));
  app.use(express.json({ limit: '64kb' }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'no-store');
    next();
  });

  const api = express.Router();
  const auth = requireSession(services);

  api.get('/health', wrap(async () => ({
    status: 'UP',
    database: (await db.ping()) ? 'CONNECTED' : 'DOWN',
    database_title: config.databaseTitle,
    time: clock().toISOString(),
  })));

  api.post('/auth/login', wrap(async (req) => services.auth.login(req.body && req.body.username, req.body && req.body.password)));
  api.post('/auth/logout', wrap(async (req) => services.auth.logout(bearerToken(req))));
  api.get('/auth/me', auth, wrap(async (req) => req.actor));
  api.post('/auth/change-password', auth, wrap(async (req) => services.auth.changePassword(
    req.actor, req.body.currentPassword, req.body.newPassword)));

  // Customers and properties
  api.get('/customers', auth, wrap((req) => services.customers.search(req.actor, req.query.q, req.query.limit)));
  api.post('/customers', auth, wrap((req) => services.customers.create(req.actor, req.body || {})));
  api.get('/customers/:id', auth, wrap((req) => services.customers.get(req.actor, req.params.id)));
  api.put('/customers/:id', auth, wrap((req) => services.customers.update(req.actor, req.params.id, req.body || {})));
  api.post('/customers/:id/properties', auth, wrap((req) => services.customers.addProperty(req.actor, req.params.id, req.body || {})));

  // Policies
  api.post('/policies/rate', auth, wrap((req) => services.policies.rate(req.actor, req.body || {})));
  api.post('/policies/quote', auth, wrap((req) => services.policies.createQuote(req.actor, req.body || {})));
  api.get('/policies', auth, wrap((req) => services.policies.search(req.actor, req.query)));
  api.get('/policies/:id', auth, wrap((req) => services.policies.get(req.actor, req.params.id)));
  api.post('/policies/:id/referral', auth, wrap((req) => services.policies.decideReferral(
    req.actor, req.params.id, req.body.version, req.body.decision, req.body.note)));
  api.post('/policies/:id/bind', auth, wrap((req) => services.policies.bind(req.actor, req.params.id, req.body.version)));
  api.post('/policies/:id/endorse', auth, wrap((req) => services.policies.endorse(
    req.actor, req.params.id, req.body.version, req.body.changes || {}, req.body.reason)));
  api.post('/policies/:id/cancel', auth, wrap(async (req) => {
    const approver = req.body.approverUsername
      ? await services.auth.verifyApprover(req.body.approverUsername, req.body.approverPassword)
      : null;
    return services.policies.cancel(req.actor, req.params.id, req.body.version, req.body.cancelDate, req.body.reason, approver);
  }));
  api.post('/policies/:id/reinstate', auth, wrap((req) => services.policies.reinstate(req.actor, req.params.id, req.body.version)));
  api.post('/policies/:id/renew', auth, wrap((req) => services.policies.renew(req.actor, req.params.id)));

  // Claims
  api.get('/claims', auth, wrap((req) => services.claims.search(req.actor, req.query)));
  api.post('/claims', auth, wrap((req) => services.claims.fileClaim(req.actor, req.body || {})));
  api.get('/claims/adjusters', auth, wrap((req) => services.claims.listAdjusters(req.actor)));
  api.get('/claims/:id', auth, wrap((req) => services.claims.get(req.actor, req.params.id)));
  api.post('/claims/:id/assign', auth, wrap((req) => services.claims.assign(req.actor, req.params.id, req.body.version, req.body.adjusterUserId)));
  api.post('/claims/:id/reserve', auth, wrap((req) => services.claims.setReserve(req.actor, req.params.id, req.body.version, req.body.amount)));
  api.post('/claims/:id/payments', auth, wrap(async (req) => {
    const approver = req.body.approverUsername
      ? await services.auth.verifyApprover(req.body.approverUsername, req.body.approverPassword)
      : null;
    return services.claims.pay(req.actor, req.params.id, req.body.version, req.body.amount, req.body.payee, approver);
  }));
  api.post('/claims/:id/recoveries', auth, wrap((req) => services.claims.recordRecovery(req.actor, req.params.id, req.body.amount, req.body.source)));
  api.post('/claims/:id/fraud', auth, wrap((req) => services.claims.setFraudReview(req.actor, req.params.id, req.body.version, req.body.flag, req.body.note)));
  api.post('/claims/:id/deny', auth, wrap((req) => services.claims.deny(req.actor, req.params.id, req.body.version, req.body.reason)));
  api.post('/claims/:id/close', auth, wrap((req) => services.claims.close(req.actor, req.params.id, req.body.version, req.body.note)));

  // Billing
  api.get('/invoices', auth, wrap((req) => services.billing.listInvoices(req.actor, req.query)));
  api.post('/invoices/:id/payments', auth, wrap((req) => services.billing.recordPayment(req.actor, req.params.id, req.body.amount, req.body.method)));
  api.post('/policies/:id/refunds', auth, wrap(async (req) => {
    const approver = req.body.approverUsername
      ? await services.auth.verifyApprover(req.body.approverUsername, req.body.approverPassword)
      : null;
    return services.billing.issueRefund(req.actor, req.params.id, req.body.amount, req.body.reason, approver);
  }));
  api.post('/policies/:id/payment-plan', auth, wrap((req) => services.billing.createPaymentPlan(req.actor, req.params.id, req.body.instalments, req.body.startDate)));
  api.get('/billing/commission', auth, wrap((req) => services.billing.commissionReport(req.actor, req.query.month)));

  // Reports
  api.get('/reports/policies', auth, wrap((req) => services.reports.policyRegister(req.actor, req.query)));
  api.get('/reports/claims', auth, wrap((req) => services.reports.claimsRegister(req.actor, req.query)));
  api.get('/reports/aging', auth, wrap((req) => services.reports.agingReport(req.actor)));
  api.get('/reports/summary', auth, wrap((req) => services.reports.operationsSummary(req.actor)));

  // Underwriting: moratoriums, referral queue and rating factors
  api.get('/underwriting/moratoriums', auth, wrap((req) => services.underwriting.listMoratoriums(req.actor)));
  api.post('/underwriting/moratoriums', auth, wrap((req) => services.underwriting.createMoratorium(req.actor, req.body || {})));
  api.post('/underwriting/moratoriums/:id/lift', auth, wrap((req) => services.underwriting.liftMoratorium(req.actor, req.params.id)));
  api.get('/underwriting/referrals', auth, wrap((req) => services.underwriting.referralQueue(req.actor)));
  api.get('/underwriting/rating', auth, wrap((req) => services.underwriting.listRatingFactors(req.actor)));
  api.put('/underwriting/rating/:type/:key', auth, wrap((req) => services.underwriting.updateRatingFactor(
    req.actor, req.params.type, req.params.key, (req.body || {}).basisPoints)));

  // Reinsurance: treaties and cession report
  api.get('/reinsurance/treaties', auth, wrap((req) => services.reinsurance.listTreaties(req.actor)));
  api.post('/reinsurance/treaties', auth, wrap((req) => services.reinsurance.createTreaty(req.actor, req.body || {})));
  api.get('/reinsurance/cessions', auth, wrap((req) => services.reinsurance.cessionReport(req.actor)));

  // Documents: metadata list, upload, and content download (raw bytes, attachment)
  api.get('/documents', auth, wrap((req) => services.documents.list(req.actor, {
    customerId: req.query.customerId, policyId: req.query.policyId, claimId: req.query.claimId,
  })));
  api.post('/documents', auth, wrap((req) => services.documents.upload(req.actor, req.body || {})));
  api.get('/documents/:id/content', auth, async (req, res, next) => {
    try {
      const file = await services.documents.content(req.actor, req.params.id);
      res.set('Content-Type', file.contentType);
      res.set('Content-Disposition', `attachment; filename="${file.fileName}"`);
      res.send(file.bytes);
    } catch (err) {
      next(err);
    }
  });

  // Correspondence: templates, letters per policy, and the local send simulation
  api.get('/correspondence/templates', auth, wrap((req) => services.correspondence.listTemplates(req.actor)));
  api.get('/correspondence', auth, wrap((req) => services.correspondence.list(req.actor, req.query.policyId)));
  api.post('/correspondence', auth, wrap((req) => services.correspondence.draft(req.actor, req.body || {})));
  api.post('/correspondence/:id/send', auth, wrap((req) => services.correspondence.send(req.actor, req.params.id)));

  // Workflow: assignees, tasks, diary and notifications
  api.get('/workflow/assignees', auth, wrap((req) => services.workflow.listAssignees(req.actor)));
  api.get('/workflow/tasks', auth, wrap((req) => services.workflow.listTasks(req.actor, req.query.status)));
  api.post('/workflow/tasks', auth, wrap((req) => services.workflow.createTask(req.actor, req.body || {})));
  api.post('/workflow/tasks/:id/complete', auth, wrap((req) => services.workflow.completeTask(req.actor, req.params.id)));
  api.get('/workflow/diary', auth, wrap((req) => services.workflow.listDiary(req.actor, req.query.entityType, req.query.entityRef)));
  api.post('/workflow/diary', auth, wrap((req) => services.workflow.addDiary(req.actor, req.body || {})));
  api.get('/workflow/notifications', auth, wrap((req) => services.workflow.listNotifications(req.actor)));
  api.post('/workflow/notifications/:id/read', auth, wrap((req) => services.workflow.markRead(req.actor, req.params.id)));

  // Administration, audit and jobs
  api.get('/admin/users', auth, wrap(async (req) => {
    return services.auth.listUsers(req.actor);
  }));
  api.post('/admin/users', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'admin.users');
    return services.auth.createUser(req.actor, req.body || {});
  }));
  api.post('/admin/users/:id/reset-password', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'admin.users');
    return services.auth.resetPassword(req.actor, Number(req.params.id));
  }));
  api.post('/admin/users/:id/active', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'admin.users');
    return services.auth.setActive(req.actor, Number(req.params.id), Boolean(req.body.active));
  }));
  api.get('/admin/audit', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'audit.read');
    return services.audit.search(req.actor, req.query);
  }));
  api.get('/admin/jobs', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'jobs.run');
    return {
      jobs: jobs.jobNames(),
      history: await db.all('SELECT run_id, job_name, requested_by, started_at, finished_at, status, records_processed, message FROM job_runs ORDER BY run_id DESC LIMIT 50'),
    };
  }));
  api.post('/admin/jobs/:name/run', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'jobs.run');
    return jobs.run(req.params.name, req.actor.username);
  }));
  api.get('/admin/config', auth, wrap(async (req) => {
    requireAdmin(req.actor, 'config.read');
    return {
      databaseTitle: config.databaseTitle,
      sessionIdleMinutes: config.sessionIdleMinutes,
      lockoutThreshold: config.lockoutThreshold,
      lockoutMinutes: config.lockoutMinutes,
      refundApprovalThresholdCents: config.refundApprovalThresholdCents,
      claimPaymentApprovalThresholdCents: config.claimPaymentApprovalThresholdCents,
      renewalWindowDays: config.renewalWindowDays,
      searchResultLimit: config.searchResultLimit,
    };
  }));

  app.use(API_PREFIX, api);
  app.use(API_PREFIX, (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such API route' } });
  });

  // Static client bundle (built by webpack into dist/). Absent before the first build.
  if (fs.existsSync(path.join(config.clientDistDir, 'index.html'))) {
    app.use(express.static(config.clientDistDir));
  }

  app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400) {
      res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
      return;
    }
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request is larger than the server accepts' } });
      return;
    }
    if (err instanceof AppError) {
      if (err.status >= 500) logger.error('request failed', { path: req.path, error: err.message });
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    if (err && err.code === 'DATABASE_UNAVAILABLE') {
      logger.error('database unavailable', { path: req.path });
      res.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The database is not reachable. Check the server log.' } });
      return;
    }
    logger.error('unhandled error', { path: req.path, error: err && err.message });
    res.status(500).json({ error: { code: 'INTERNAL', message: 'An unexpected error occurred. Details are in the server log.' } });
  });

  return app;
}

/** Admin screens require the permission check to happen on the server, not just in the client menu. */
function requireAdmin(actor, permission) {
  if (!actor.permissions.includes(permission)) {
    throw new AppError(403, 'FORBIDDEN', `You do not have permission to perform this action (${permission})`);
  }
}

module.exports = { createApp, bearerToken };
