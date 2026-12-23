'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict, unprocessable } = require('../errors');
const { requireId, requireInt, requireIsoDate, requireText } = require('../domain/validation');
const { parseMoneyToCents, requirePositiveCents } = require('../domain/money');
const { daysBetween, nowIso } = require('../domain/dates');
const { toCsv } = require('./reports');
const { recordAudit } = require('./audit');

const TREATY_CODE = /^[A-Z][A-Z0-9-]{2,19}$/;

/**
 * Quota-share treaties. A cession is the share of each in-force policy's premium and sum insured
 * that a treaty takes, using basis points: cession_bp 2500 = 25%. Figures are integer cents,
 * rounded half up per policy, so totals reproduce exactly from the rows.
 */
function createReinsuranceService({ db, config, clock }) {
  const now = () => nowIso(clock);

  return {
    async listTreaties(actor) {
      assertPermission(actor, 'reinsurance.read');
      return db.all('SELECT * FROM treaties ORDER BY treaty_code');
    },

    async createTreaty(actor, input = {}) {
      assertPermission(actor, 'treaty.manage');
      const code = String(input.treatyCode || '').trim().toUpperCase();
      if (!TREATY_CODE.test(code)) throw unprocessable('Treaty code must be 3-20 capitals, digits or dashes, starting with a letter');
      const name = requireText(input.name, 'Treaty name', 100);
      const reinsurer = requireText(input.reinsurer, 'Reinsurer', 100);
      const percent = Number(input.cessionPercent);
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw unprocessable('Cession percent must be above 0 and at most 100');
      const cessionBp = requireInt(Math.round(percent * 100), 'Cession', 1, 10000);
      const limitCents = requirePositiveCents(input.limit, 'Treaty limit');
      const termStart = requireIsoDate(input.termStart, 'Term start');
      const termEnd = requireIsoDate(input.termEnd, 'Term end');
      if (daysBetween(termStart, termEnd) <= 0) throw unprocessable('Term end must be after term start');
      let treatyId;
      await db.transaction(async (tx) => {
        const dup = await tx.get('SELECT treaty_id FROM treaties WHERE treaty_code = ?', [code]);
        if (dup) throw conflict('A treaty with this code already exists', 'DUPLICATE_TREATY');
        const result = await tx.run(
          `INSERT INTO treaties (treaty_code, name, reinsurer, cession_bp, limit_cents, term_start, term_end, is_active, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [code, name, reinsurer, cessionBp, limitCents, termStart, termEnd, actor.username, now()],
        );
        treatyId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'TREATY_CREATE', entityType: 'TREATY', entityId: code, outcome: 'SUCCESS' }, clock);
      });
      return { treatyId };
    },

    /**
     * Cessions per treaty over bound policies whose term overlaps the treaty term. The ceded
     * premium is the policy premium times the cession share; the ceded sum is capped at the
     * treaty limit per policy.
     */
    async cessionReport(actor) {
      assertPermission(actor, 'reinsurance.read');
      const treaties = await db.all('SELECT * FROM treaties WHERE is_active = 1 ORDER BY treaty_code');
      const rows = [];
      for (let i = 0; i < treaties.length; i += 1) {
        const t = treaties[i];
        const policies = await db.all(
          `SELECT sum_insured_cents, premium_cents FROM policies
            WHERE status = 'BOUND' AND term_start <= ? AND term_end >= ?`,
          [t.term_end, t.term_start],
        );
        let premiumTotal = 0;
        let sumTotal = 0;
        policies.forEach((p) => {
          premiumTotal += Math.round((p.premium_cents * t.cession_bp) / 10000);
          sumTotal += Math.round((Math.min(p.sum_insured_cents, t.limit_cents) * t.cession_bp) / 10000);
        });
        rows.push({
          treaty_code: t.treaty_code,
          name: t.name,
          reinsurer: t.reinsurer,
          cession_percent: t.cession_bp / 100,
          policies: policies.length,
          ceded_premium_cents: premiumTotal,
          ceded_sum_cents: sumTotal,
        });
      }
      const generatedAt = now();
      const columns = [
        { header: 'Treaty', value: (r) => r.treaty_code },
        { header: 'Reinsurer', value: (r) => r.reinsurer },
        { header: 'Cession %', value: (r) => r.cession_percent },
        { header: 'Policies', value: (r) => r.policies },
        { header: 'Ceded premium', value: (r) => (r.ceded_premium_cents / 100).toFixed(2) },
        { header: 'Ceded sum insured', value: (r) => (r.ceded_sum_cents / 100).toFixed(2) },
      ];
      return { generatedAt, rows, csv: toCsv(columns, rows, generatedAt) };
    },
  };
}

module.exports = { createReinsuranceService, TREATY_CODE };
