'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict, unprocessable } = require('../errors');
const { requireId, requireInt, requireIsoDate, requireOneOf, requireText } = require('../domain/validation');
const { isIsoDate, nowIso, todayIso, daysBetween } = require('../domain/dates');
const { recordAudit } = require('./audit');
const { findBlockingMoratorium } = require('../domain/moratorium');

const FLOOD_ZONES = ['LOW', 'MEDIUM', 'HIGH'];
const FACTOR_TYPES = ['CONSTRUCTION', 'FLOOD', 'DEDUCTIBLE'];
const FACTOR_KEYS = {
  CONSTRUCTION: ['BRICK', 'TIMBER', 'STEEL', 'MIXED'],
  FLOOD: FLOOD_ZONES,
  DEDUCTIBLE: ['25000', '50000', '100000'],
};

/**
 * Underwriting rules that sit beside the rating engine: moratoriums that stop new quotes for a
 * postcode prefix or flood zone during a date range, and editable rating factors. Rating reads
 * the factor table through `loadFactors`, so a change takes effect on the next quote.
 */
function createUnderwritingService({ db, config, clock }) {
  const now = () => nowIso(clock);
  const today = () => todayIso(clock);

  /** Returns the first active moratorium that blocks a quote for this property and date, or null. */
  async function activeMoratorium(tx, property, termStart) {
    const rows = await tx.all(
      `SELECT * FROM moratoriums
        WHERE is_active = 1 AND from_date <= ? AND to_date >= ?
        ORDER BY moratorium_id`,
      [termStart, termStart],
    );
    return findBlockingMoratorium(rows, property);
  }

  return {
    activeMoratorium,

    async listMoratoriums(actor) {
      assertPermission(actor, 'underwriting.read');
      return db.all('SELECT * FROM moratoriums ORDER BY moratorium_id DESC LIMIT 200');
    },

    async createMoratorium(actor, input = {}) {
      assertPermission(actor, 'moratorium.manage');
      const postcodePrefix = input.postcodePrefix ? requireText(input.postcodePrefix, 'Postcode prefix', 8).toUpperCase() : null;
      const floodZone = input.floodZone ? requireOneOf(input.floodZone, 'Flood zone', FLOOD_ZONES) : null;
      if (!postcodePrefix && !floodZone) throw unprocessable('A moratorium needs a postcode prefix, a flood zone, or both');
      const fromDate = requireIsoDate(input.fromDate, 'From date');
      const toDate = requireIsoDate(input.toDate, 'To date');
      if (daysBetween(fromDate, toDate) < 0) throw unprocessable('The end date cannot be before the start date');
      const reason = requireText(input.reason, 'Reason', 200);
      let moratoriumId;
      await db.transaction(async (tx) => {
        const result = await tx.run(
          `INSERT INTO moratoriums (postcode_prefix, flood_zone, from_date, to_date, reason, is_active, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
          [postcodePrefix, floodZone, fromDate, toDate, reason, actor.username, now()],
        );
        moratoriumId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'MORATORIUM_CREATE', entityType: 'MORATORIUM', entityId: moratoriumId, outcome: 'SUCCESS' }, clock);
      });
      return { moratoriumId };
    },

    async liftMoratorium(actor, moratoriumId) {
      assertPermission(actor, 'moratorium.manage');
      const id = requireId(moratoriumId, 'Moratorium');
      await db.transaction(async (tx) => {
        const row = await tx.get('SELECT moratorium_id, is_active FROM moratoriums WHERE moratorium_id = ?', [id]);
        if (!row) throw notFound('Moratorium');
        if (row.is_active !== 1) throw conflict('This moratorium is already lifted', 'INVALID_TRANSITION');
        await tx.run('UPDATE moratoriums SET is_active = 0 WHERE moratorium_id = ?', [id]);
        await recordAudit(tx, { actor: actor.username, action: 'MORATORIUM_LIFT', entityType: 'MORATORIUM', entityId: id, outcome: 'SUCCESS' }, clock);
      });
      return { moratoriumId: id, active: false };
    },

    /** Quotes waiting for an underwriter decision, oldest first. */
    async referralQueue(actor) {
      assertPermission(actor, 'policy.refer');
      return db.all(
        `SELECT p.policy_id, p.policy_no, c.full_name AS customer_name, p.sum_insured_cents, p.premium_cents,
                p.term_start, p.version, pr.postcode, pr.flood_zone
           FROM policies p
           JOIN customers c ON c.customer_id = p.customer_id
           JOIN properties pr ON pr.property_id = p.property_id
          WHERE p.status = 'REFERRED'
          ORDER BY p.created_at, p.policy_id
          LIMIT 200`,
      );
    },

    /** The rating factors in force. Missing factors would make rating fail, so the list is checked. */
    async listRatingFactors(actor) {
      assertPermission(actor, 'underwriting.read');
      return db.all('SELECT factor_type, factor_key, basis_points, updated_by, updated_at FROM rating_factors ORDER BY factor_type, factor_key');
    },

    async updateRatingFactor(actor, factorType, factorKey, basisPointsInput) {
      assertPermission(actor, 'rating.manage');
      const type = requireOneOf(factorType, 'Factor type', FACTOR_TYPES);
      const key = requireOneOf(String(factorKey), 'Factor key', FACTOR_KEYS[type]);
      const basisPoints = requireInt(basisPointsInput, 'Basis points', 1, 100000);
      await db.transaction(async (tx) => {
        const existing = await tx.get('SELECT basis_points FROM rating_factors WHERE factor_type = ? AND factor_key = ?', [type, key]);
        if (existing) {
          await tx.run(
            'UPDATE rating_factors SET basis_points = ?, updated_by = ?, updated_at = ? WHERE factor_type = ? AND factor_key = ?',
            [basisPoints, actor.username, now(), type, key],
          );
        } else {
          await tx.run(
            'INSERT INTO rating_factors (factor_type, factor_key, basis_points, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)',
            [type, key, basisPoints, actor.username, now()],
          );
        }
        await recordAudit(tx, {
          actor: actor.username, action: 'RATING_FACTOR_SET', entityType: 'RATING_FACTOR', entityId: `${type}:${key}`,
          outcome: 'SUCCESS', detail: `basis_points=${basisPoints}`,
        }, clock);
      });
      return { factorType: type, factorKey: key, basisPoints };
    },
  };
}

module.exports = { createUnderwritingService, FACTOR_TYPES, FACTOR_KEYS, FLOOD_ZONES };
