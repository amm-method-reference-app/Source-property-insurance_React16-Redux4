'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict, unprocessable, approvalRequired } = require('../errors');
const { requireId, requireInt, requireIsoDate, requireOneOf, requireText } = require('../domain/validation');
const { requirePositiveCents, formatCents, unearnedPremium } = require('../domain/money');
const { PAYMENT_METHODS } = require('../domain/lifecycle');
const { todayIso, nowIso, addDays } = require('../domain/dates');
const { recordAudit } = require('./audit');

function createBillingService({ db, config, clock }) {
  const now = () => nowIso(clock);
  const today = () => todayIso(clock);

  async function nextInvoiceNo(tx) {
    const seq = await tx.get('SELECT COALESCE(MAX(invoice_id), 0) + 1 AS n FROM invoices');
    return `INV${String(seq.n).padStart(6, '0')}`;
  }

  return {
    /** Records a payment against an invoice. Overpayment is rejected; the invoice closes when fully paid. */
    async recordPayment(actor, invoiceId, amountText, method) {
      assertPermission(actor, 'billing.write');
      const id = requireId(invoiceId, 'Invoice');
      const amountCents = requirePositiveCents(amountText, 'Payment amount');
      const payMethod = requireOneOf(method, 'Payment method', PAYMENT_METHODS);
      let result;
      await db.transaction(async (tx) => {
        const invoice = await tx.get('SELECT * FROM invoices WHERE invoice_id = ?', [id]);
        if (!invoice) throw notFound('Invoice');
        if (invoice.status === 'PAID' || invoice.status === 'VOID') throw conflict(`Invoice is ${invoice.status}`, 'INVALID_TRANSITION');
        const outstanding = invoice.amount_cents - invoice.paid_cents;
        if (amountCents > outstanding) throw unprocessable(`Payment exceeds the outstanding balance of ${formatCents(outstanding)}`);
        const newPaid = invoice.paid_cents + amountCents;
        const newStatus = newPaid === invoice.amount_cents ? 'PAID' : invoice.status;
        const update = await tx.run(
          'UPDATE invoices SET paid_cents = ?, status = ? WHERE invoice_id = ? AND paid_cents = ?',
          [newPaid, newStatus, id, invoice.paid_cents],
        );
        if (update.changes !== 1) throw conflict('This invoice was updated by someone else. Reload and try again.', 'STALE_VERSION');
        await tx.run(
          'INSERT INTO payments (invoice_id, amount_cents, method, received_at, recorded_by) VALUES (?, ?, ?, ?, ?)',
          [id, amountCents, payMethod, now(), actor.username],
        );
        await recordAudit(tx, { actor: actor.username, action: 'PAYMENT_RECORD', entityType: 'INVOICE', entityId: invoice.invoice_no, outcome: 'SUCCESS', detail: `amount=${amountCents}` }, clock);
        result = { invoiceId: id, paidCents: newPaid, status: newStatus };
      });
      return result;
    },

    /** Issues a manual refund against a policy. Above the threshold a different supervisor must approve. */
    async issueRefund(actor, policyId, amountText, reason, approver) {
      assertPermission(actor, 'billing.write');
      const id = requireId(policyId, 'Policy');
      const amountCents = requirePositiveCents(amountText, 'Refund amount');
      const note = requireText(reason, 'Refund reason', 200);
      let result;
      await db.transaction(async (tx) => {
        const policy = await tx.get('SELECT policy_no, premium_cents FROM policies WHERE policy_id = ?', [id]);
        if (!policy) throw notFound('Policy');
        const paidRow = await tx.get(
          `SELECT COALESCE(SUM(i.paid_cents), 0) AS paid FROM invoices i WHERE i.policy_id = ?`,
          [id],
        );
        const refundedRow = await tx.get('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM refunds WHERE policy_id = ?', [id]);
        if (amountCents > paidRow.paid - refundedRow.total) {
          throw unprocessable('Refund exceeds the premium paid and not yet refunded');
        }
        if (amountCents >= config.refundApprovalThresholdCents) {
          if (!approver || approver.username === actor.username || !approver.permissions.includes('billing.approve')) {
            throw approvalRequired(`Refunds of ${formatCents(config.refundApprovalThresholdCents)} or more need a different supervisor to approve`);
          }
        }
        const approvedBy = amountCents >= config.refundApprovalThresholdCents ? approver.username : 'AUTO (below approval threshold)';
        await tx.run(
          'INSERT INTO refunds (policy_id, amount_cents, reason, issued_by, approved_by, issued_at) VALUES (?, ?, ?, ?, ?, ?)',
          [id, amountCents, note, actor.username, approvedBy, now()],
        );
        await recordAudit(tx, { actor: actor.username, action: 'REFUND_ISSUE', entityType: 'POLICY', entityId: policy.policy_no, outcome: 'SUCCESS', detail: `amount=${amountCents}; approver=${approvedBy}` }, clock);
        result = { policyId: id, refundedCents: amountCents, approvedBy };
      });
      return result;
    },

    /**
     * Creates an instalment plan for a bound policy: N equal instalments due monthly from `startDate`.
     * Any rounding remainder is added to the final instalment so the total equals the premium.
     */
    async createPaymentPlan(actor, policyId, instalments, startDate) {
      assertPermission(actor, 'billing.write');
      const id = requireId(policyId, 'Policy');
      const count = requireInt(instalments, 'Number of instalments', 2, 12);
      const start = requireIsoDate(startDate, 'Start date');
      let created;
      await db.transaction(async (tx) => {
        const policy = await tx.get('SELECT policy_id, policy_no, status, premium_cents FROM policies WHERE policy_id = ?', [id]);
        if (!policy) throw notFound('Policy');
        if (policy.status !== 'BOUND') throw conflict('Payment plans can only be created on bound policies', 'INVALID_TRANSITION');
        const open = await tx.get("SELECT COUNT(*) AS n FROM invoices WHERE policy_id = ? AND status IN ('OPEN','OVERDUE')", [id]);
        if (open.n > 0) throw conflict('Settle open invoices before creating a payment plan', 'INVALID_TRANSITION');
        const base = Math.floor(policy.premium_cents / count);
        const remainder = policy.premium_cents - base * count;
        const invoiceNumbers = [];
        for (let k = 0; k < count; k += 1) {
          const amount = k === count - 1 ? base + remainder : base;
          const invoiceNo = await nextInvoiceNo(tx);
          await tx.run(
            `INSERT INTO invoices (invoice_no, policy_id, amount_cents, paid_cents, due_date, status, created_at)
             VALUES (?, ?, ?, 0, ?, 'OPEN', ?)`,
            [invoiceNo, id, amount, addDays(start, 30 * k), now()],
          );
          invoiceNumbers.push(invoiceNo);
        }
        await recordAudit(tx, { actor: actor.username, action: 'PAYMENT_PLAN_CREATE', entityType: 'POLICY', entityId: policy.policy_no, outcome: 'SUCCESS', detail: `instalments=${count}` }, clock);
        created = { policyId: id, invoiceNumbers };
      });
      return created;
    },

    /** Moves due, unpaid invoices to OVERDUE. Used by the payment batch job and the billing screen. */
    async markOverdue(actor) {
      assertPermission(actor, 'billing.write');
      const result = await db.run(
        "UPDATE invoices SET status = 'OVERDUE' WHERE status = 'OPEN' AND due_date < ? AND paid_cents < amount_cents",
        [today()],
      );
      return { invoicesMarked: result.changes };
    },

    async listInvoices(actor, filters = {}) {
      assertPermission(actor, 'billing.read');
      const where = [];
      const params = [];
      if (filters.status) {
        where.push('i.status = ?');
        params.push(requireOneOf(filters.status, 'Status', ['OPEN', 'OVERDUE', 'PAID', 'VOID']));
      }
      if (filters.policyId) {
        where.push('i.policy_id = ?');
        params.push(requireId(filters.policyId, 'Policy'));
      }
      params.push(Math.min(Number(filters.limit) || config.searchResultLimit, config.searchResultLimit));
      return db.all(
        `SELECT i.invoice_id, i.invoice_no, i.amount_cents, i.paid_cents, i.due_date, i.status, p.policy_no
           FROM invoices i JOIN policies p ON p.policy_id = i.policy_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY i.invoice_id DESC LIMIT ?`,
        params,
      );
    },

    /** Commission: a flat rate in basis points on premium for policies bound in a given calendar month. */
    async commissionReport(actor, monthText) {
      assertPermission(actor, 'billing.read');
      if (!/^\d{4}-\d{2}$/.test(String(monthText || ''))) throw unprocessable('Month must be YYYY-MM');
      const rows = await db.all(
        `SELECT p.created_by AS underwriter, COUNT(*) AS policies, COALESCE(SUM(p.premium_cents), 0) AS premium_cents
           FROM policies p
          WHERE p.status IN ('BOUND','CANCELLED','EXPIRED') AND substr(p.term_start, 1, 7) = ?
          GROUP BY p.created_by ORDER BY p.created_by`,
        [monthText],
      );
      return rows.map((r) => ({
        underwriter: r.underwriter,
        policies: r.policies,
        premiumCents: r.premium_cents,
        commissionCents: Math.round((r.premium_cents * 1000) / 10000),
      }));
    },

    /** Pro-rata premium that would be refunded for a cancellation on `asOfDate`. Read-only preview. */
    previewCancellationRefund(policy, asOfDate) {
      return unearnedPremium(policy.premium_cents, policy.term_start, policy.term_end, asOfDate);
    },
  };
}

module.exports = { createBillingService };
