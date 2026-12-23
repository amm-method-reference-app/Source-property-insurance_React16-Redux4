'use strict';

const { badRequest } = require('../errors');
const { daysBetween } = require('./dates');

// Up to nine whole digits and at most two decimals. No signs, no exponents, no separators.
const MONEY_TEXT = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** Converts "1234.5" or 1234.5 to integer cents (123450). Rejects negatives and extra precision. */
function parseMoneyToCents(value, field = 'Amount') {
  let text;
  if (typeof value === 'number') {
    text = Number.isFinite(value) ? value.toFixed(2) : '';
  } else {
    text = String(value === undefined || value === null ? '' : value).trim();
  }
  const match = MONEY_TEXT.exec(text);
  if (!match) {
    throw badRequest(`${field} must be a non-negative amount with at most two decimal places`);
  }
  const whole = Number(match[1]);
  const fraction = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
  return whole * 100 + fraction;
}

function requirePositiveCents(value, field = 'Amount') {
  const cents = parseMoneyToCents(value, field);
  if (cents <= 0) throw badRequest(`${field} must be greater than zero`);
  return cents;
}

function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(Math.round(cents));
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}${whole}.${fraction}`;
}

/** Applies a rate in basis points (1/10000) to an integer amount, rounding half up. */
function applyBasisPoints(cents, basisPoints) {
  return Math.round((cents * basisPoints) / 10000);
}

/**
 * Premium not yet earned on a term, rounded down to whole cents. Used for cancellation
 * refunds and reinstatement charges (pro-rata by day).
 */
function unearnedPremium(premiumCents, termStart, termEnd, asOf) {
  const totalDays = daysBetween(termStart, termEnd);
  if (totalDays <= 0) return 0;
  const remainingDays = Math.min(Math.max(daysBetween(asOf, termEnd), 0), totalDays);
  return Math.floor((premiumCents * remainingDays) / totalDays);
}

module.exports = {
  parseMoneyToCents,
  requirePositiveCents,
  formatCents,
  applyBasisPoints,
  unearnedPremium,
};
