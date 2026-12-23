'use strict';

const { assertPermission } = require('../security/permissions');
const { badRequest } = require('../errors');
const { formatCents } = require('../domain/money');
const { parseIsoDate, todayIso, nowIso, daysBetween } = require('../domain/dates');
const { CLAIM_STATUSES, POLICY_STATUSES } = require('../domain/lifecycle');

/**
 * RFC 4180 escaping plus spreadsheet-formula neutralisation: a leading = + - @ or tab is
 * prefixed with an apostrophe so a cell cannot execute as a formula when opened in Excel.
 */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(columns, rows, generatedAt) {
  const lines = [`# Generated ${generatedAt} (synthetic demo data)`, columns.map((c) => csvCell(c.header)).join(',')];
  rows.forEach((row) => {
    lines.push(columns.map((c) => csvCell(c.value(row))).join(','));
  });
  return `${lines.join('\r\n')}\r\n`;
}

function optionalDate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (!parseIsoDate(value)) throw badRequest(`${field} must be a date in YYYY-MM-DD format`);
  return value;
}

function createReportService({ db, config, clock }) {
  const generatedAt = () => nowIso(clock);

  return {
    async policyRegister(actor, filters = {}) {
      assertPermission(actor, 'report.read');
      const from = optionalDate(filters.from, 'From date');
      const to = optionalDate(filters.to, 'To date');
      if (filters.status && !POLICY_STATUSES.includes(filters.status)) throw badRequest('Unknown policy status');
      const where = [];
      const params = [];
      if (filters.status) { where.push('p.status = ?'); params.push(filters.status); }
      if (from) { where.push('p.term_start >= ?'); params.push(from); }
      if (to) { where.push('p.term_start <= ?'); params.push(to); }
      const rows = await db.all(
        `SELECT p.policy_no, c.full_name, p.status, p.term_start, p.term_end, p.sum_insured_cents,
                p.deductible_cents, p.premium_cents, p.created_by
           FROM policies p JOIN customers c ON c.customer_id = p.customer_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY p.policy_no`,
        params,
      );
      return { generatedAt: generatedAt(), rows, csv: toCsv(POLICY_COLUMNS, rows, generatedAt()) };
    },

    async claimsRegister(actor, filters = {}) {
      assertPermission(actor, 'report.read');
      const from = optionalDate(filters.from, 'From date');
      const to = optionalDate(filters.to, 'To date');
      if (filters.status && !CLAIM_STATUSES.includes(filters.status)) throw badRequest('Unknown claim status');
      const where = [];
      const params = [];
      if (filters.status) { where.push('cl.status = ?'); params.push(filters.status); }
      if (from) { where.push('cl.loss_date >= ?'); params.push(from); }
      if (to) { where.push('cl.loss_date <= ?'); params.push(to); }
      const rows = await db.all(
        `SELECT cl.claim_no, p.policy_no, cl.loss_date, cl.cause, cl.status, cl.reserve_cents, cl.paid_cents,
                cl.fraud_flag, COALESCE(u.username, '') AS adjuster
           FROM claims cl
           JOIN policies p ON p.policy_id = cl.policy_id
           LEFT JOIN users u ON u.user_id = cl.assigned_to
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY cl.claim_no`,
        params,
      );
      return { generatedAt: generatedAt(), rows, csv: toCsv(CLAIM_COLUMNS, rows, generatedAt()) };
    },

    /** Outstanding invoice balances bucketed by days past due, as of the configured clock date. */
    async agingReport(actor) {
      assertPermission(actor, 'report.read');
      const today = todayIso(clock);
      const rows = await db.all(
        `SELECT i.invoice_no, p.policy_no, i.amount_cents, i.paid_cents, i.due_date, i.status
           FROM invoices i JOIN policies p ON p.policy_id = i.policy_id
          WHERE i.status IN ('OPEN','OVERDUE') AND i.paid_cents < i.amount_cents
          ORDER BY i.due_date, i.invoice_no`,
      );
      const enriched = rows.map((r) => {
        const daysPast = Math.max(daysBetween(r.due_date, today), 0);
        let bucket = 'NOT YET DUE';
        if (daysPast > 60) bucket = '61+ DAYS';
        else if (daysPast > 30) bucket = '31-60 DAYS';
        else if (daysPast > 0) bucket = '1-30 DAYS';
        return Object.assign({}, r, { daysPast, bucket, balanceCents: r.amount_cents - r.paid_cents });
      });
      const columns = AGING_COLUMNS;
      return { generatedAt: generatedAt(), rows: enriched, csv: toCsv(columns, enriched, generatedAt()) };
    },

    async operationsSummary(actor) {
      assertPermission(actor, 'report.read');
      const policies = await db.all('SELECT status, COUNT(*) AS n FROM policies GROUP BY status ORDER BY status');
      const claims = await db.get(
        `SELECT COUNT(*) AS open_claims, COALESCE(SUM(reserve_cents - paid_cents), 0) AS outstanding_cents
           FROM claims WHERE status NOT IN ('SETTLED','CLOSED','DENIED')`,
      );
      const overdue = await db.get("SELECT COUNT(*) AS n FROM invoices WHERE status = 'OVERDUE'");
      const jobs = await db.all(
        `SELECT job_name, status, started_at, records_processed, message FROM job_runs
          WHERE run_id IN (SELECT MAX(run_id) FROM job_runs GROUP BY job_name) ORDER BY job_name`,
      );
      return {
        generatedAt: generatedAt(),
        policiesByStatus: policies,
        openClaims: claims.open_claims,
        outstandingReserveCents: claims.outstanding_cents,
        overdueInvoices: overdue.n,
        latestJobs: jobs,
      };
    },
  };
}

const POLICY_COLUMNS = [
  { header: 'Policy no', value: (r) => r.policy_no },
  { header: 'Customer', value: (r) => r.full_name },
  { header: 'Status', value: (r) => r.status },
  { header: 'Term start', value: (r) => r.term_start },
  { header: 'Term end', value: (r) => r.term_end },
  { header: 'Sum insured', value: (r) => formatCents(r.sum_insured_cents) },
  { header: 'Deductible', value: (r) => formatCents(r.deductible_cents) },
  { header: 'Premium', value: (r) => formatCents(r.premium_cents) },
  { header: 'Underwriter', value: (r) => r.created_by },
];

const CLAIM_COLUMNS = [
  { header: 'Claim no', value: (r) => r.claim_no },
  { header: 'Policy no', value: (r) => r.policy_no },
  { header: 'Loss date', value: (r) => r.loss_date },
  { header: 'Cause', value: (r) => r.cause },
  { header: 'Status', value: (r) => r.status },
  { header: 'Reserve', value: (r) => formatCents(r.reserve_cents) },
  { header: 'Paid', value: (r) => formatCents(r.paid_cents) },
  { header: 'Fraud flag', value: (r) => (r.fraud_flag ? 'Y' : 'N') },
  { header: 'Adjuster', value: (r) => r.adjuster },
];

const AGING_COLUMNS = [
  { header: 'Invoice no', value: (r) => r.invoice_no },
  { header: 'Policy no', value: (r) => r.policy_no },
  { header: 'Due date', value: (r) => r.due_date },
  { header: 'Days past due', value: (r) => r.daysPast },
  { header: 'Bucket', value: (r) => r.bucket },
  { header: 'Balance', value: (r) => formatCents(r.balanceCents) },
];

module.exports = { createReportService, csvCell, toCsv };
