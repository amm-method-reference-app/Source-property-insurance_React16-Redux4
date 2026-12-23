'use strict';

const { badRequest } = require('../errors');
const { applyBasisPoints, formatCents } = require('./money');

// Rates are illustrative training values, not an actuarial rating manual.
const CONSTRUCTION_RATE_BP = { BRICK: 12, STEEL: 10, MIXED: 15, TIMBER: 18 };
const FLOOD_FACTOR_BP = { LOW: 10000, MEDIUM: 12500, HIGH: 16000 };
const DEDUCTIBLE_FACTOR_BP = { 25000: 10000, 50000: 9500, 100000: 9000 };
const DEDUCTIBLE_OPTIONS_CENTS = [25000, 50000, 100000];
const MAX_SUM_INSURED_CENTS = 500000000; // 5,000,000.00 offered limit
const REFERRAL_SUM_INSURED_CENTS = 150000000; // 1,500,000.00
const MINIMUM_PREMIUM_CENTS = 5000; // 50.00
const OLD_BUILD_YEAR = 1970;
const OLD_BUILD_FACTOR_BP = 11000;
const CLAIM_SURCHARGE_BP_PER_CLAIM = 1500;
const MAX_CLAIMS_SURCHARGED = 3;
const CLAIM_LOOKBACK_DAYS = 1095;

/**
 * Premium = sum insured x construction rate, then multiplied by flood, age, claims-history
 * and deductible factors. Each step rounds to whole cents, so results are reproducible.
 */
/** Built-in factors. Stored overrides (rating_factors rows) replace individual entries. */
function defaultTable() {
  return {
    CONSTRUCTION: Object.assign({}, CONSTRUCTION_RATE_BP),
    FLOOD: Object.assign({}, FLOOD_FACTOR_BP),
    DEDUCTIBLE: Object.assign({}, DEDUCTIBLE_FACTOR_BP),
  };
}

/** Merges stored factor rows over the built-in table. Unknown keys are ignored. */
function tableFromRows(rows) {
  const table = defaultTable();
  (rows || []).forEach((row) => {
    if (table[row.factor_type] && Object.prototype.hasOwnProperty.call(table[row.factor_type], row.factor_key)) {
      table[row.factor_type][row.factor_key] = row.basis_points;
    }
  });
  return table;
}

function ratePolicy({ sumInsuredCents, deductibleCents, property, priorClaimCount, table }) {
  const factors = table || defaultTable();
  const baseBp = factors.CONSTRUCTION[property.construction_type];
  const floodBp = factors.FLOOD[property.flood_zone];
  const deductibleBp = factors.DEDUCTIBLE[deductibleCents];
  if (baseBp === undefined || floodBp === undefined) {
    throw badRequest('Property has an unsupported construction type or flood zone');
  }
  if (deductibleBp === undefined) {
    throw badRequest('Deductible must be one of 250.00, 500.00 or 1000.00');
  }
  const ageBp = property.year_built < OLD_BUILD_YEAR ? OLD_BUILD_FACTOR_BP : 10000;
  const claimBp = 10000 + Math.min(priorClaimCount, MAX_CLAIMS_SURCHARGED) * CLAIM_SURCHARGE_BP_PER_CLAIM;

  let premium = applyBasisPoints(sumInsuredCents, baseBp);
  premium = applyBasisPoints(premium, floodBp);
  premium = applyBasisPoints(premium, ageBp);
  premium = applyBasisPoints(premium, claimBp);
  premium = applyBasisPoints(premium, deductibleBp);
  premium = Math.max(premium, MINIMUM_PREMIUM_CENTS);

  return {
    premiumCents: premium,
    factors: { baseBp, floodBp, ageBp, claimBp, deductibleBp },
  };
}

/** Human-readable reasons that send a quote to underwriting referral. Empty means straight-through. */
function referralReasons({ sumInsuredCents, property, priorClaimCount }) {
  const reasons = [];
  if (sumInsuredCents > REFERRAL_SUM_INSURED_CENTS) {
    reasons.push(`Sum insured above ${formatCents(REFERRAL_SUM_INSURED_CENTS)} needs referral`);
  }
  if (property.flood_zone === 'HIGH') {
    reasons.push('Property is in a HIGH flood zone');
  }
  if (priorClaimCount >= 2) {
    reasons.push('Two or more claims in the last three years');
  }
  return reasons;
}

module.exports = {
  ratePolicy,
  defaultTable,
  tableFromRows,
  referralReasons,
  CLAIM_LOOKBACK_DAYS,
  DEDUCTIBLE_OPTIONS_CENTS,
  MAX_SUM_INSURED_CENTS,
  REFERRAL_SUM_INSURED_CENTS,
  CONSTRUCTION_RATE_BP,
};
