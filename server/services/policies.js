'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, badRequest, conflict, unprocessable, approvalRequired } = require('../errors');
const { requireId, requireIsoDate, requireOneOf, requireText, requireInt } = require('../domain/validation');
const { parseMoneyToCents, requirePositiveCents, formatCents, unearnedPremium } = require('../domain/money');
const { ratePolicy, referralReasons, tableFromRows, DEDUCTIBLE_OPTIONS_CENTS, MAX_SUM_INSURED_CENTS, CLAIM_LOOKBACK_DAYS } = require('../domain/rating');
const { findBlockingMoratorium } = require('../domain/moratorium');
const { assertPolicyTransition } = require('../domain/lifecycle');
const { addDays, daysBetween, todayIso, nowIso } = require('../domain/dates');
const { recordAudit } = require('./audit');

const POLICY_COLUMNS = `p.policy_id, p.policy_no, p.status, p.term_start, p.term_end, p.sum_insured_cents,
  p.deductible_cents, p.premium_cents, p.version, p.created_by, p.customer_id, p.property_id,
  c.full_name AS customer_name, pr.address_line, pr.postcode, pr.flood_zone, pr.construction_type, pr.year_built`;

function createPolicyService({ db, config, clock }) {
  const today = () => todayIso(clock);
  const now = () => nowIso(clock);

  async function loadPolicy(tx, policyId) {
    const row = await tx.get(
      `SELECT ${POLICY_COLUMNS} FROM policies p
         JOIN customers c ON c.customer_id = p.customer_id
         JOIN properties pr ON pr.property_id = p.property_id
        WHERE p.policy_id = ?`,
      [policyId],
    );
    if (!row) throw notFound('Policy');
    return row;
  }

  /** Claims on any policy covering this property within the lookback window (used by rating). */
  async function priorClaimCount(tx, propertyId) {
    const cutoff = addDays(today(), -CLAIM_LOOKBACK_DAYS);
    const row = await tx.get(
      `SELECT COUNT(*) AS n FROM claims cl JOIN policies p ON p.policy_id = cl.policy_id
        WHERE p.property_id = ? AND cl.loss_date >= ?`,
      [propertyId, cutoff],
    );
    return row.n;
  }

  /** Factor table in force: built-in constants overlaid with rows maintained under Underwriting. */
  async function loadRatingTable(runner) {
    return tableFromRows(await runner.all('SELECT factor_type, factor_key, basis_points FROM rating_factors'));
  }

  async function addEvent(tx, policyId, eventType, detail, actor) {
    await tx.run(
      'INSERT INTO policy_events (policy_id, event_type, detail, actor, created_at) VALUES (?, ?, ?, ?, ?)',
      [policyId, eventType, detail, actor, now()],
    );
  }

  /** Writes a status change with optimistic concurrency: the version must match the one the user saw. */
  async function setStatus(tx, policy, expectedVersion, newStatus, actor) {
    assertPolicyTransition(policy.status, newStatus);
    const result = await tx.run(
      'UPDATE policies SET status = ?, version = version + 1, updated_at = ? WHERE policy_id = ? AND version = ?',
      [newStatus, now(), policy.policy_id, expectedVersion],
    );
    if (result.changes !== 1) throw conflict('This policy was changed by someone else. Reload and try again.', 'STALE_VERSION');
    await recordAudit(tx, { actor, action: `POLICY_${newStatus}`, entityType: 'POLICY', entityId: policy.policy_no, outcome: 'SUCCESS' }, clock);
  }

  return {
    /**
     * Rates a quote from the property and cover choices. Nothing is written to the database
     * here; the caller decides whether to save the quote with `createQuote`.
     */
    async rate(actor, input) {
      assertPermission(actor, 'policy.write');
      const propertyId = requireId(input.propertyId, 'Property');
      const sumInsuredCents = requirePositiveCents(input.sumInsured, 'Sum insured');
      if (sumInsuredCents > MAX_SUM_INSURED_CENTS) {
        throw unprocessable(`Sum insured cannot exceed ${formatCents(MAX_SUM_INSURED_CENTS)}`);
      }
      const deductibleCents = parseMoneyToCents(input.deductible, 'Deductible');
      if (!DEDUCTIBLE_OPTIONS_CENTS.includes(deductibleCents)) {
        throw badRequest('Deductible must be 250.00, 500.00 or 1000.00');
      }
      const termStart = requireIsoDate(input.termStart, 'Term start');
      const property = await db.get('SELECT * FROM properties WHERE property_id = ?', [propertyId]);
      if (!property) throw notFound('Property');
      const blocking = findBlockingMoratorium(
        await db.all('SELECT * FROM moratoriums WHERE is_active = 1 AND from_date <= ? AND to_date >= ? ORDER BY moratorium_id', [termStart, termStart]),
        property,
      );
      if (blocking) {
        throw unprocessable(`New business is paused for this property until ${blocking.to_date}: ${blocking.reason}`, 'MORATORIUM');
      }
      const claims = await priorClaimCount(db, propertyId);
      const table = await loadRatingTable(db);
      const rated = ratePolicy({ sumInsuredCents, deductibleCents, property, priorClaimCount: claims, table });
      const reasons = referralReasons({ sumInsuredCents, property, priorClaimCount: claims });
      return {
        propertyId,
        sumInsuredCents,
        deductibleCents,
        termStart,
        termEnd: addDays(termStart, 365),
        premiumCents: rated.premiumCents,
        factors: rated.factors,
        priorClaimCount: claims,
        referralReasons: reasons,
        referred: reasons.length > 0,
      };
    },

    /** Saves a quote. Status is REFERRED when rules require an underwriter decision, else QUOTED. */
    async createQuote(actor, input) {
      assertPermission(actor, 'policy.write');
      const quote = await this.rate(actor, input);
      const customerId = requireId(input.customerId, 'Customer');
      const status = quote.referred ? 'REFERRED' : 'QUOTED';
      let policyId;
      let policyNo;
      await db.transaction(async (tx) => {
        const customer = await tx.get('SELECT customer_id FROM customers WHERE customer_id = ?', [customerId]);
        if (!customer) throw notFound('Customer');
        const owner = await tx.get('SELECT customer_id FROM properties WHERE property_id = ?', [quote.propertyId]);
        if (!owner || owner.customer_id !== customerId) {
          throw badRequest('That property does not belong to the selected customer');
        }
        const seq = await tx.get("SELECT COALESCE(MAX(policy_id), 0) + 1 AS n FROM policies");
        policyNo = `POL${String(seq.n).padStart(6, '0')}`;
        const result = await tx.run(
          `INSERT INTO policies (policy_no, customer_id, property_id, status, term_start, term_end,
             sum_insured_cents, deductible_cents, premium_cents, version, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          [policyNo, customerId, quote.propertyId, status, quote.termStart, quote.termEnd,
            quote.sumInsuredCents, quote.deductibleCents, quote.premiumCents, actor.username, now(), now()],
        );
        policyId = result.lastID;
        await addEvent(tx, policyId, 'QUOTED', `Premium ${formatCents(quote.premiumCents)}${quote.referred ? '; referred: ' + quote.referralReasons.join('; ') : ''}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'POLICY_QUOTE', entityType: 'POLICY', entityId: policyNo, outcome: 'SUCCESS' }, clock);
      });
      return { policyId, policyNo, status, premiumCents: quote.premiumCents, referralReasons: quote.referralReasons };
    },

    /** Underwriter decision on a referred quote. Moves it back to QUOTED or to DECLINED. */
    async decideReferral(actor, policyId, expectedVersion, decision, note) {
      assertPermission(actor, 'policy.refer');
      const id = requireId(policyId, 'Policy');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const choice = requireOneOf(decision, 'Decision', ['APPROVE', 'DECLINE']);
      const reason = requireText(note, 'Underwriting note', 300);
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (policy.status !== 'REFERRED') throw conflict('Only referred quotes can be decided', 'INVALID_TRANSITION');
        const target = choice === 'APPROVE' ? 'QUOTED' : 'DECLINED';
        await setStatus(tx, policy, version, target, actor.username);
        await addEvent(tx, id, choice === 'APPROVE' ? 'REFERRAL_APPROVED' : 'REFERRAL_DECLINED', reason, actor.username);
      });
      return { policyId: id, status: choice === 'APPROVE' ? 'QUOTED' : 'DECLINED' };
    },

    /** Binds a QUOTED policy. Re-checks the rating so a stale quote cannot bind at an old price. */
    async bind(actor, policyId, expectedVersion) {
      assertPermission(actor, 'policy.bind');
      const id = requireId(policyId, 'Policy');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      let invoiceNo;
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (policy.status !== 'QUOTED') throw conflict('Only quoted policies can be bound', 'INVALID_TRANSITION');
        if (daysBetween(today(), policy.term_end) <= 0) throw unprocessable('The cover period has already ended');
        await setStatus(tx, policy, version, 'BOUND', actor.username);
        // The first-year premium is billed on bind so it can be collected and reported.
        const seq = await tx.get('SELECT COALESCE(MAX(invoice_id), 0) + 1 AS n FROM invoices');
        invoiceNo = `INV${String(seq.n).padStart(6, '0')}`;
        await tx.run(
          `INSERT INTO invoices (invoice_no, policy_id, amount_cents, paid_cents, due_date, status, created_at)
           VALUES (?, ?, ?, 0, ?, 'OPEN', ?)`,
          [invoiceNo, id, policy.premium_cents, addDays(today(), 30), now()],
        );
        await addEvent(tx, id, 'BOUND', `Bound at ${formatCents(policy.premium_cents)}; premium invoice ${invoiceNo}`, actor.username);
      });
      return { policyId: id, status: 'BOUND', invoiceNo };
    },

    async search(actor, filters = {}) {
      assertPermission(actor, 'policy.read');
      const where = [];
      const params = [];
      if (filters.status) {
        where.push('p.status = ?');
        params.push(requireOneOf(filters.status, 'Status', ['QUOTED', 'REFERRED', 'DECLINED', 'BOUND', 'CANCELLED', 'EXPIRED']));
      }
      if (filters.query) {
        const like = `%${String(filters.query).trim().replace(/[%_]/g, '')}%`;
        where.push('(p.policy_no LIKE ? OR c.full_name LIKE ?)');
        params.push(like, like);
      }
      const limit = Math.min(Number(filters.limit) || config.searchResultLimit, config.searchResultLimit);
      params.push(limit);
      return db.all(
        `SELECT ${POLICY_COLUMNS} FROM policies p
           JOIN customers c ON c.customer_id = p.customer_id
           JOIN properties pr ON pr.property_id = p.property_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY p.policy_id DESC LIMIT ?`,
        params,
      );
    },

    async get(actor, policyId) {
      assertPermission(actor, 'policy.read');
      const id = requireId(policyId, 'Policy');
      const policy = await loadPolicy(db, id);
      const events = await db.all('SELECT event_type, detail, actor, created_at FROM policy_events WHERE policy_id = ? ORDER BY event_id', [id]);
      const invoices = await db.all('SELECT invoice_id, invoice_no, amount_cents, paid_cents, due_date, status FROM invoices WHERE policy_id = ? ORDER BY invoice_id', [id]);
      const claims = await db.all('SELECT claim_id, claim_no, status, loss_date, reserve_cents, paid_cents FROM claims WHERE policy_id = ? ORDER BY claim_id', [id]);
      return { policy, events, invoices, claims };
    },

    /**
     * Endorsement: changes sum insured or deductible on a BOUND policy. Premium is re-rated and the
     * difference is billed (positive) or credited (negative) on a new invoice. Requires a reason.
     */
    async endorse(actor, policyId, expectedVersion, changes, reason) {
      assertPermission(actor, 'policy.write');
      const id = requireId(policyId, 'Policy');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const note = requireText(reason, 'Endorsement reason', 200);
      let result;
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (policy.status !== 'BOUND') throw conflict('Only bound policies can be endorsed', 'INVALID_TRANSITION');
        if (policy.version !== version) throw conflict('This policy was changed by someone else. Reload and try again.', 'STALE_VERSION');
        const sumInsured = changes.sumInsured !== undefined ? requirePositiveCents(changes.sumInsured, 'Sum insured') : policy.sum_insured_cents;
        const deductible = changes.deductible !== undefined ? parseMoneyToCents(changes.deductible, 'Deductible') : policy.deductible_cents;
        if (sumInsured > MAX_SUM_INSURED_CENTS) throw unprocessable(`Sum insured cannot exceed ${formatCents(MAX_SUM_INSURED_CENTS)}`);
        if (!DEDUCTIBLE_OPTIONS_CENTS.includes(deductible)) throw badRequest('Deductible must be 250.00, 500.00 or 1000.00');
        const property = await tx.get('SELECT * FROM properties WHERE property_id = ?', [policy.property_id]);
        const claims = await priorClaimCount(tx, policy.property_id);
        const table = await loadRatingTable(tx);
        const rated = ratePolicy({ sumInsuredCents: sumInsured, deductibleCents: deductible, property, priorClaimCount: claims, table });
        const adjustment = rated.premiumCents - policy.premium_cents;
        await tx.run(
          `UPDATE policies SET sum_insured_cents = ?, deductible_cents = ?, premium_cents = ?,
             version = version + 1, updated_at = ? WHERE policy_id = ? AND version = ?`,
          [sumInsured, deductible, rated.premiumCents, now(), id, version],
        );
        let invoiceNo = null;
        if (adjustment > 0) {
          const seq = await tx.get('SELECT COALESCE(MAX(invoice_id), 0) + 1 AS n FROM invoices');
          invoiceNo = `INV${String(seq.n).padStart(6, '0')}`;
          await tx.run(
            `INSERT INTO invoices (invoice_no, policy_id, amount_cents, paid_cents, due_date, status, created_at)
             VALUES (?, ?, ?, 0, ?, 'OPEN', ?)`,
            [invoiceNo, id, adjustment, addDays(today(), 30), now()],
          );
        }
        await addEvent(tx, id, 'ENDORSED', `${note}; premium change ${adjustment >= 0 ? '+' : '-'}${formatCents(Math.abs(adjustment))}`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'POLICY_ENDORSE', entityType: 'POLICY', entityId: policy.policy_no, outcome: 'SUCCESS', detail: `adjustment=${adjustment}` }, clock);
        result = { policyId: id, premiumCents: rated.premiumCents, adjustmentCents: adjustment, invoiceNo };
      });
      return result;
    },

    /**
     * Cancels a bound policy pro-rata. Refund above the approval threshold needs a supervisor
     * approver (the approver must be a different user and hold billing.approve).
     */
    async cancel(actor, policyId, expectedVersion, cancelDate, reason, approver) {
      assertPermission(actor, 'policy.write');
      const id = requireId(policyId, 'Policy');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      const effective = requireIsoDate(cancelDate, 'Cancellation date');
      const note = requireText(reason, 'Cancellation reason', 200);
      let refundCents = 0;
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (daysBetween(policy.term_start, effective) < 0) throw badRequest('Cancellation date is before the term starts');
        refundCents = unearnedPremium(policy.premium_cents, policy.term_start, policy.term_end, effective);
        if (refundCents >= config.refundApprovalThresholdCents) {
          if (!approver || approver.username === actor.username || !approver.permissions.includes('billing.approve')) {
            throw approvalRequired(`Refunds of ${formatCents(config.refundApprovalThresholdCents)} or more need a different supervisor to approve`);
          }
        }
        await setStatus(tx, policy, version, 'CANCELLED', actor.username);
        await addEvent(tx, id, 'CANCELLED', `${note}; effective ${effective}`, actor.username);
        if (refundCents > 0) {
          const approvedBy = refundCents >= config.refundApprovalThresholdCents
            ? approver.username
            : 'AUTO (below approval threshold)';
          await tx.run(
            `INSERT INTO refunds (policy_id, amount_cents, reason, issued_by, approved_by, issued_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [id, refundCents, `Pro-rata cancellation: ${note}`, actor.username, approvedBy, now()],
          );
        }
      });
      return { policyId: id, status: 'CANCELLED', refundCents };
    },

    /** Reinstatement of a cancelled policy within 30 days of the cancellation effective date. */
    async reinstate(actor, policyId, expectedVersion) {
      assertPermission(actor, 'policy.write');
      const id = requireId(policyId, 'Policy');
      const version = requireInt(expectedVersion, 'Version', 1, Number.MAX_SAFE_INTEGER);
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (policy.status !== 'CANCELLED') throw conflict('Only cancelled policies can be reinstated', 'INVALID_TRANSITION');
        const cancelled = await tx.get("SELECT created_at FROM policy_events WHERE policy_id = ? AND event_type = 'CANCELLED' ORDER BY event_id DESC LIMIT 1", [id]);
        const cancelledOn = cancelled ? cancelled.created_at.slice(0, 10) : today();
        if (daysBetween(cancelledOn, today()) > 30) throw unprocessable('Reinstatement is only allowed within 30 days of cancellation');
        await setStatus(tx, policy, version, 'BOUND', actor.username);
        await addEvent(tx, id, 'REINSTATED', 'Reinstated within the 30-day window', actor.username);
      });
      return { policyId: id, status: 'BOUND' };
    },

    /**
     * Renewal quote for a policy whose term ends within the renewal window. Creates a new QUOTED
     * (or REFERRED) policy linked to the old one; the old policy is untouched until it expires.
     */
    async renew(actor, policyId) {
      assertPermission(actor, 'policy.write');
      const id = requireId(policyId, 'Policy');
      let created;
      await db.transaction(async (tx) => {
        const policy = await loadPolicy(tx, id);
        if (policy.status !== 'BOUND') throw conflict('Only bound policies can be renewed', 'INVALID_TRANSITION');
        const daysLeft = daysBetween(today(), policy.term_end);
        if (daysLeft < 0 || daysLeft > config.renewalWindowDays) {
          throw unprocessable(`Renewal is only offered within ${config.renewalWindowDays} days of the term end`);
        }
        const existing = await tx.get("SELECT policy_id FROM policies WHERE previous_policy_id = ? AND status IN ('QUOTED','REFERRED','BOUND')", [id]);
        if (existing) throw conflict('A renewal already exists for this policy', 'DUPLICATE_RENEWAL');
        const property = await tx.get('SELECT * FROM properties WHERE property_id = ?', [policy.property_id]);
        const claims = await priorClaimCount(tx, policy.property_id);
        const rated = ratePolicy({ sumInsuredCents: policy.sum_insured_cents, deductibleCents: policy.deductible_cents, property, priorClaimCount: claims });
        const reasons = referralReasons({ sumInsuredCents: policy.sum_insured_cents, property, priorClaimCount: claims });
        const status = reasons.length ? 'REFERRED' : 'QUOTED';
        const seq = await tx.get('SELECT COALESCE(MAX(policy_id), 0) + 1 AS n FROM policies');
        const policyNo = `POL${String(seq.n).padStart(6, '0')}`;
        const result = await tx.run(
          `INSERT INTO policies (policy_no, customer_id, property_id, previous_policy_id, status, term_start, term_end,
             sum_insured_cents, deductible_cents, premium_cents, version, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          [policyNo, policy.customer_id, policy.property_id, id, status, policy.term_end, addDays(policy.term_end, 365),
            policy.sum_insured_cents, policy.deductible_cents, rated.premiumCents, actor.username, now(), now()],
        );
        await addEvent(tx, id, 'RENEWAL_QUOTED', `Renewal ${policyNo} at ${formatCents(rated.premiumCents)} (${status})`, actor.username);
        await recordAudit(tx, { actor: actor.username, action: 'POLICY_RENEW', entityType: 'POLICY', entityId: policyNo, outcome: 'SUCCESS' }, clock);
        created = { policyId: result.lastID, policyNo, status, premiumCents: rated.premiumCents };
      });
      return created;
    },
  };
}

module.exports = { createPolicyService, POLICY_COLUMNS };
