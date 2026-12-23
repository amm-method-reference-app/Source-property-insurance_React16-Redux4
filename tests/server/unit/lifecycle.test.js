'use strict';

const L = require('../../../server/domain/lifecycle');

describe('policy transitions', () => {
  test.each([
    ['QUOTED', 'BOUND'], ['QUOTED', 'DECLINED'], ['REFERRED', 'QUOTED'],
    ['BOUND', 'CANCELLED'], ['BOUND', 'EXPIRED'], ['CANCELLED', 'BOUND'],
  ])('allows %s -> %s', (from, to) => {
    expect(L.canTransition(L.POLICY_TRANSITIONS, from, to)).toBe(true);
    expect(() => L.assertPolicyTransition(from, to)).not.toThrow();
  });

  test.each([
    ['BOUND', 'QUOTED'], ['DECLINED', 'BOUND'], ['EXPIRED', 'BOUND'], ['QUOTED', 'EXPIRED'], ['BOUND', 'BOUND'],
  ])('forbids %s -> %s with a 409', (from, to) => {
    expect(L.canTransition(L.POLICY_TRANSITIONS, from, to)).toBe(false);
    try {
      L.assertPolicyTransition(from, to);
      throw new Error('expected a throw');
    } catch (err) {
      expect(err.status).toBe(409);
      expect(err.code).toBe('INVALID_TRANSITION');
    }
  });

  test('an unknown status has no outgoing transitions', () => {
    expect(L.canTransition(L.POLICY_TRANSITIONS, 'NOPE', 'BOUND')).toBe(false);
  });
});

describe('claim transitions', () => {
  test('a settled claim can only be closed', () => {
    expect(() => L.assertClaimTransition('SETTLED', 'CLOSED')).not.toThrow();
    expect(() => L.assertClaimTransition('SETTLED', 'OPEN')).toThrow('A claim cannot move from SETTLED to OPEN');
  });
  test('closed and denied claims are terminal', () => {
    expect(() => L.assertClaimTransition('CLOSED', 'OPEN')).toThrow();
    expect(() => L.assertClaimTransition('DENIED', 'ASSIGNED')).toThrow();
  });
  test('a reserved claim may be reassigned and re-reserved without leaving RESERVED', () => {
    expect(() => L.assertClaimTransition('RESERVED', 'RESERVED')).not.toThrow();
    expect(() => L.assertClaimTransition('RESERVED', 'ASSIGNED')).not.toThrow();
  });
  test('fraud review can be cleared back to OPEN', () => {
    expect(() => L.assertClaimTransition('FRAUD_REVIEW', 'OPEN')).not.toThrow();
  });
});
