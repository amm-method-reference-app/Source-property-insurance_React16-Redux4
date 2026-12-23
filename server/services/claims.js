'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict, unprocessable, approvalRequired, forbidden } = require('../errors');
const { requireId, requireIsoDate, requireOneOf, requireText, requireInt } = require('../domain/validation');
const { parseMoneyToCents, requirePositiveCents, formatCents } = require('../domain/money');
const { assertClaimTransition, CLAIM_CAUSES, CLAIM_STATUSES } = require('../domain/lifecycle');
const { daysBetween, todayIso, nowIso } = require('../domain/dates');
const { recordAudit } = require('./audit');

const RECOVERY_SOURCES = ['SUBROGATION', 'SALVAGE', 'THIRD_PARTY'];

function createClaimService({ db, config, clock }) {
  const now = () => nowIso(clock);
  const today = () => todayIso(clock);

  async function loadClaim(tx, claimId) {
    const claim = await tx.get(
      `SELECT cl.*, p.status AS policy_status, p.term_start, p.term_end, p.sum_insured_cents,
              p.policy_no, p.customer_id, c.full_name AS customer_name
         FROM claims cl
         JOIN policies p ON p.policy_id = cl.policy_id
         JOIN customers c ON c.customer_id = p.customer_id
        WHERE cl.claim_id = ?`,
      [claimId],
    );
    if (!claim) throw notFound('Claim');
    return claim;
  }

  async function activity(tx, claimId, type, note, actor) {
    await tx.run(
      'INSERT INTO claim_activity (claim_id, activity_type, note, actor, created_at) VALUES (?, ?, ?, ?, ?)',
      [claimId, type, note, actor, now()],
    );
  }

  /** Updates a claim only if the version still matches; otherwise another user changed it first. */
  async function guardedUpdate(tx, claimId, expectedVersion, assignments, values) {
    const sets = assignments.join(', '); // each entry is already of the form "column = ?"
    const result = await tx.run(
      `UPDATE claims SET ${sets}, version = version + 1, updated_at = ? WHERE claim_id = ? AND version = ?`,
      values.concat([now(), claimId, expectedVersion]),
    );
    if (result.changes !== 1) throw conflict('This claim was changed by someone else. Reload and try again.', 'STALE_VERSION');
  }

  return {
    /**
     * First notice of loss. The loss must fall inside the policy term, the policy must be BOUND,
     * and a loss may not be reported more than 90 days after it happened.
     */
    async fileClaim(actor, input) {
      assertPermission(actor, 'claim.write');
      const policyId = requireId(input.policyId, 'Policy');
      const lossDate = requireIsoDate(input.lossDate, 'Loss date');
      const reportedDate = requireIsoDate(input.reportedDate || today(), 'Reported date');
      const cause = requireOneOf(input.cause, 'Cause', CLAIM_CAUSES);
      const description = requireText(input.description, 'Description', 500);
      if (daysBetween(lossDate, reportedDate) < 0) throw unprocessable('Reported date cannot be before the loss date');
      if (daysBetween(lossDate, reportedDate) > 90) throw unprocessable('Losses must be reported within 90 days');
      let claimId;
      let claimNo;
      await db.transaction(async (tx) => {
        const policy = await tx.get('SELECT policy_id, policy_no, status, term_start, term_end FROM policies WHERE policy_id = ?', [policyId]);
        if (!policy) throw notFound('Policy');
        if (policy.status !== 'BOUND') throw conflict('Claims can only be filed against a bound policy', 'INVALID_TRANSITION');
        if (daysBetween(policy.term_start, lossDate) < 0 || daysBetween(lossDate, policy.term_end) < 0) {
          throw unprocessable('The loss date falls outside the policy term');
        }
        const seq = await tx.get("SELECT COALESCE(MAX(CAST(SUBSTR(claim_no, 4) AS INTEGER)), 0) + 1 AS n FROM claims");
        claimNo = `CLM${String(seq.n).padStart(6, '0')}`;
        const result = await tx.run(
          `INSERT INTO claims (claim_no, policy_id, loss_date, reported_date, cause, description, status,
             reserve_cents, paid_cents, fraud_flag, assigned_to, version, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'OPEN', 0, 0, 0, NULL, 1, ?, ?, ?)`,
          [claimNo, policyId, lossDate, reportedDate, cause, description, actor.username, now(), now()],
        );
        claimId = result.lastID;
        await activity(tx, claimId, 'FNOL', `First notice of loss (${cause})`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_FNOL', entityType: 'CLAIM', entityId: claimNo, outcome: 'SUCCESS' }, clock);
      });
      return { claimId, claimNo, status: 'OPEN' };
    },

    async search(actor, filters = {}) {
      assertPermission(actor, 'claim.read');
      const where = [];
      const params = [];
      if (filters.status) {
        where.push('cl.status = ?');
        params.push(requireOneOf(filters.status, 'Status', CLAIM_STATUSES));
      }
      if (filters.query) {
        const like = `%${String(filters.query).trim().replace(/[%_]/g, '')}%`;
        where.push('(cl.claim_no LIKE ? OR c.full_name LIKE ?)');
        params.push(like, like);
      }
      params.push(Math.min(Number(filters.limit) || config.searchResultLimit, config.searchResultLimit));
      return db.all(
        `SELECT cl.claim_id, cl.claim_no, cl.status, cl.loss_date, cl.cause, cl.reserve_cents, cl.paid_cents,
                cl.fraud_flag, cl.version, p.policy_no, c.full_name AS customer_name
           FROM claims cl JOIN policies p ON p.policy_id = cl.policy_id JOIN customers c ON c.customer_id = p.customer_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY cl.claim_id DESC LIMIT ?`,
        params,
      );
    },

    /** Active users who can own a claim. Needs only claim.write so a supervisor can assign without admin rights. */
    async listAdjusters(actor) {
      assertPermission(actor, 'claim.write');
      return db.all(
        "SELECT user_id, username, full_name, role_code FROM users WHERE role_code IN ('CLAIMS_ADJUSTER','SUPERVISOR') AND is_active = 1 ORDER BY username",
      );
    },

    async get(actor, claimId) {
      assertPermission(actor, 'claim.read');
      const id = requireId(claimId, 'Claim');
      const claim = await loadClaim(db, id);
      const payments = await db.all('SELECT amount_cents, payee, requested_by, approved_by, paid_at FROM claim_payments WHERE claim_id = ? ORDER BY claim_payment_id', [id]);
      const recoveries = await db.all('SELECT amount_cents, source, recorded_by, recovered_at FROM claim_recoveries WHERE claim_id = ? ORDER BY recovery_id', [id]);
      const activities = await db.all('SELECT activity_type, note, actor, created_at FROM claim_activity WHERE claim_id = ? ORDER BY activity_id', [id]);
      return { claim, payments, recoveries, activities, outstandingCents: claim.reserve_cents - claim.paid_cents };
    },

    async assign(actor, claimId, expectedVersion, adjusterUserId) {
      assertPermission(actor, 'claim.write');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const adjusterId = requireId(adjusterUserId, 'Adjuster');
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        const adjuster = await tx.get("SELECT user_id, username FROM users WHERE user_id = ? AND role_code IN ('CLAIMS_ADJUSTER','SUPERVISOR') AND is_active = 1", [adjusterId]);
        if (!adjuster) throw unprocessable('Assignee must be an active claims adjuster or supervisor');
        // A reserved claim stays RESERVED when its adjuster changes; other claims become ASSIGNED.
        const target = claim.status === 'RESERVED' ? 'RESERVED' : 'ASSIGNED';
        assertClaimTransition(claim.status, target);
        await guardedUpdate(tx, id, version, ['assigned_to = ?', 'status = ?'], [adjusterId, target]);
        await activity(tx, id, 'ASSIGNED', `Assigned to ${adjuster.username}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_ASSIGN', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS' }, clock);
      });
      return { claimId: id, status: 'ASSIGNED' };
    },

    /** Sets the reserve. Reserve may only move up or down to a value that still covers all payments. */
    async setReserve(actor, claimId, expectedVersion, reserveText) {
      assertPermission(actor, 'claim.reserve');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const reserveCents = parseMoneyToCents(reserveText, 'Reserve');
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        if (!['ASSIGNED', 'RESERVED'].includes(claim.status)) throw conflict('Reserves can only be set on an assigned claim', 'INVALID_TRANSITION');
        if (reserveCents < claim.paid_cents) throw unprocessable('Reserve cannot be lower than the amount already paid');
        if (reserveCents > claim.sum_insured_cents) throw unprocessable('Reserve cannot exceed the sum insured');
        const nextStatus = reserveCents > 0 ? 'RESERVED' : 'ASSIGNED';
        assertClaimTransition(claim.status, nextStatus);
        await guardedUpdate(tx, id, version, ['reserve_cents = ?', 'status = ?'], [reserveCents, nextStatus]);
        await activity(tx, id, 'RESERVE', `Reserve set to ${formatCents(reserveCents)}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_RESERVE', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS', detail: `reserve=${reserveCents}` }, clock);
      });
      return { claimId: id, reserveCents };
    },

    /**
     * Pays a claim. Payments may not exceed the reserve. Payments at or above the approval threshold
     * need a different supervisor to approve, and that approval is required in the same request.
     */
    async pay(actor, claimId, expectedVersion, amountText, payee, approver) {
      assertPermission(actor, 'claim.pay');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const amountCents = requirePositiveCents(amountText, 'Payment amount');
      const payeeName = requireText(payee, 'Payee', 120);
      let result;
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        if (!['RESERVED'].includes(claim.status)) throw conflict('Payments can only be made on a reserved claim', 'INVALID_TRANSITION');
        if (claim.paid_cents + amountCents > claim.reserve_cents) {
          throw unprocessable(`Payment exceeds the outstanding reserve of ${formatCents(claim.reserve_cents - claim.paid_cents)}`);
        }
        if (amountCents >= config.claimPaymentApprovalThresholdCents) {
          if (!approver || approver.username === actor.username || !approver.permissions.includes('claim.approve')) {
            throw approvalRequired(`Payments of ${formatCents(config.claimPaymentApprovalThresholdCents)} or more need a different supervisor to approve`);
          }
        }
        const approvedBy = amountCents >= config.claimPaymentApprovalThresholdCents ? approver.username : actor.username;
        const newPaid = claim.paid_cents + amountCents;
        const settled = newPaid === claim.reserve_cents;
        await guardedUpdate(tx, id, version, ['paid_cents = ?', 'status = ?'], [newPaid, settled ? 'SETTLED' : 'RESERVED']);
        await tx.run(
          `INSERT INTO claim_payments (claim_id, amount_cents, payee, requested_by, approved_by, paid_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, amountCents, payeeName, actor.username, approvedBy, now()],
        );
        await activity(tx, id, 'PAYMENT', `Paid ${formatCents(amountCents)} to ${payeeName}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_PAY', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS', detail: `amount=${amountCents}` }, clock);
        result = { claimId: id, paidCents: newPaid, status: settled ? 'SETTLED' : 'RESERVED' };
      });
      return result;
    },

    /** Records a recovery (subrogation, salvage or third-party). Recoveries reduce net incurred only. */
    async recordRecovery(actor, claimId, amountText, source) {
      assertPermission(actor, 'claim.write');
      const id = requireId(claimId, 'Claim');
      const amountCents = requirePositiveCents(amountText, 'Recovery amount');
      const recoverySource = requireOneOf(source, 'Recovery source', RECOVERY_SOURCES);
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        if (claim.paid_cents === 0) throw unprocessable('Recoveries can only be recorded once a payment has been made');
        const existing = await tx.get('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM claim_recoveries WHERE claim_id = ?', [id]);
        if (existing.total + amountCents > claim.paid_cents) {
          throw unprocessable('Total recoveries cannot exceed the amount paid on the claim');
        }
        await tx.run(
          'INSERT INTO claim_recoveries (claim_id, amount_cents, source, recorded_by, recovered_at) VALUES (?, ?, ?, ?, ?)',
          [id, amountCents, recoverySource, actor.username, now()],
        );
        await activity(tx, id, 'RECOVERY', `${recoverySource} recovery ${formatCents(amountCents)}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_RECOVERY', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS' }, clock);
      });
      return { claimId: id, recovered: true };
    },

    /** Moves a claim into or out of fraud review. Only supervisors may clear a fraud flag. */
    async setFraudReview(actor, claimId, expectedVersion, flag, note) {
      assertPermission(actor, 'claim.write');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const reason = requireText(note, 'Fraud review note', 300);
      const raise = Boolean(flag);
      if (!raise && !actor.permissions.includes('claim.approve')) {
        throw forbidden('Only a supervisor can clear a fraud review');
      }
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        // Clearing a fraud flag returns the claim to the state its reserve and adjuster imply.
        let target = 'FRAUD_REVIEW';
        if (!raise) {
          if (claim.reserve_cents > 0) target = 'RESERVED';
          else target = claim.assigned_to ? 'ASSIGNED' : 'OPEN';
        }
        if (claim.status === target) throw conflict('Claim is already in that state', 'INVALID_TRANSITION');
        assertClaimTransition(claim.status, target);
        await guardedUpdate(tx, id, version, ['status = ?', 'fraud_flag = ?'], [target, raise ? 1 : 0]);
        await activity(tx, id, raise ? 'FRAUD_REFERRAL' : 'FRAUD_CLEARED', reason, actor.username);
        await recordAudit(tx, { actor: actor.username, action: raise ? 'CLAIM_FRAUD_REFER' : 'CLAIM_FRAUD_CLEAR', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS' }, clock);
      });
      return { claimId: id, status: raise ? 'FRAUD_REVIEW' : 'OPEN' };
    },

    /** Closes a claim: settled claims close once the balance is fully paid, denied claims close directly. */
    async close(actor, claimId, expectedVersion, outcomeNote) {
      assertPermission(actor, 'claim.write');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const note = requireText(outcomeNote, 'Closure note', 300);
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        assertClaimTransition(claim.status, 'CLOSED');
        if (claim.status === 'SETTLED' && claim.paid_cents !== claim.reserve_cents) {
          throw unprocessable('Claim cannot close while part of the reserve is unpaid');
        }
        await guardedUpdate(tx, id, version, ['status = ?'], ['CLOSED']);
        await activity(tx, id, 'CLOSED', note, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_CLOSE', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS' }, clock);
      });
      return { claimId: id, status: 'CLOSED' };
    },

    /** Denies an open or fraud-review claim with a reason (no payments are possible afterwards). */
    async deny(actor, claimId, expectedVersion, reason) {
      assertPermission(actor, 'claim.approve');
      const id = requireId(claimId, 'Claim');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const note = requireText(reason, 'Denial reason', 300);
      await db.transaction(async (tx) => {
        const claim = await loadClaim(tx, id);
        if (claim.paid_cents > 0) throw unprocessable('A claim with payments cannot be denied');
        assertClaimTransition(claim.status, 'DENIED');
        await guardedUpdate(tx, id, version, ['status = ?', 'reserve_cents = ?'], ['DENIED', 0]);
        await activity(tx, id, 'DENIED', note, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'CLAIM_DENY', entityType: 'CLAIM', entityId: claim.claim_no, outcome: 'SUCCESS' }, clock);
      });
      return { claimId: id, status: 'DENIED' };
    },
  };
}

module.exports = { createClaimService, RECOVERY_SOURCES };
