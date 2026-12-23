'use strict';

const { parseMoneyToCents, requirePositiveCents, formatCents, applyBasisPoints, unearnedPremium } = require('../../../server/domain/money');

describe('parseMoneyToCents', () => {
  test.each([
    ['1234.50', 123450],
    ['1234.5', 123450],
    ['1234', 123400],
    ['0.05', 5],
    [' 12.34 ', 1234],
    [1234.5, 123450],
    [0, 0],
  ])('parses %p as %p cents', (input, cents) => {
    expect(parseMoneyToCents(input)).toBe(cents);
  });

  test.each([
    ['-1.00'], ['1.234'], ['1,000.00'], ['1e3'], ['abc'], [''], [null], [undefined], [NaN], ['1.2.3'],
  ])('rejects %p', (input) => {
    expect(() => parseMoneyToCents(input, 'Amount')).toThrow(/Amount must be a non-negative amount/);
  });

  test('error is a 400 validation failure', () => {
    try {
      parseMoneyToCents('bad');
      throw new Error('expected a throw');
    } catch (err) {
      expect(err.status).toBe(400);
      expect(err.code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('requirePositiveCents', () => {
  test('accepts a positive amount', () => {
    expect(requirePositiveCents('0.01')).toBe(1);
  });
  test('rejects zero with the field name in the message', () => {
    expect(() => requirePositiveCents('0', 'Refund amount')).toThrow('Refund amount must be greater than zero');
  });
});

describe('formatCents', () => {
  test('formats whole and fractional amounts', () => {
    expect(formatCents(123450)).toBe('1234.50');
    expect(formatCents(5)).toBe('0.05');
    expect(formatCents(0)).toBe('0.00');
  });
  test('keeps the sign for negatives', () => {
    expect(formatCents(-5)).toBe('-0.05');
  });
});

describe('applyBasisPoints', () => {
  test('applies a rate in basis points', () => {
    expect(applyBasisPoints(100000, 12)).toBe(120);
    expect(applyBasisPoints(100000, 10000)).toBe(100000);
  });
  test('rounds half up to whole cents', () => {
    expect(applyBasisPoints(5, 5000)).toBe(3);
    expect(applyBasisPoints(4, 5000)).toBe(2);
  });
});

describe('unearnedPremium', () => {
  test('returns the pro-rata unused premium, rounded down', () => {
    // 2026-07-02 to 2027-01-01 is 183 of 365 days remaining.
    expect(unearnedPremium(36500, '2026-01-01', '2027-01-01', '2026-07-02')).toBe(18300);
  });
  test('is the whole premium before the term starts and zero after it ends', () => {
    expect(unearnedPremium(36500, '2026-01-01', '2027-01-01', '2025-12-01')).toBe(36500);
    expect(unearnedPremium(36500, '2026-01-01', '2027-01-01', '2027-02-01')).toBe(0);
  });
  test('returns zero for a non-positive term', () => {
    expect(unearnedPremium(36500, '2026-01-01', '2026-01-01', '2026-01-01')).toBe(0);
  });
});
