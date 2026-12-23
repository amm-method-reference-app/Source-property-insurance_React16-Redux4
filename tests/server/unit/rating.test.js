'use strict';

const rating = require('../../../server/domain/rating');

const brick = { construction_type: 'BRICK', flood_zone: 'LOW', year_built: 1990 };

describe('ratePolicy', () => {
  test('applies each factor in turn and the deductible discount last', () => {
    // 1,000,000.00 x 12 bp = 120000; flood, age and claims factors are neutral; 9500 bp deductible.
    const result = rating.ratePolicy({ sumInsuredCents: 100000000, deductibleCents: 50000, property: brick, priorClaimCount: 0 });
    expect(result.premiumCents).toBe(114000);
    expect(result.factors).toEqual({ baseBp: 12, floodBp: 10000, ageBp: 10000, claimBp: 10000, deductibleBp: 9500 });
  });

  test('an old building (built before 1970) takes the age loading', () => {
    const result = rating.ratePolicy({
      sumInsuredCents: 100000000, deductibleCents: 50000, property: { ...brick, year_built: 1960 }, priorClaimCount: 0,
    });
    expect(result.factors.ageBp).toBe(11000);
    expect(result.premiumCents).toBe(125400);
  });

  test('prior claims add a surcharge capped at three claims', () => {
    const three = rating.ratePolicy({ sumInsuredCents: 100000000, deductibleCents: 50000, property: brick, priorClaimCount: 3 });
    const five = rating.ratePolicy({ sumInsuredCents: 100000000, deductibleCents: 50000, property: brick, priorClaimCount: 5 });
    expect(three.factors.claimBp).toBe(14500);
    expect(five.premiumCents).toBe(three.premiumCents);
  });

  test('premium never falls below the minimum of 50.00', () => {
    const result = rating.ratePolicy({ sumInsuredCents: 100, deductibleCents: 100000, property: brick, priorClaimCount: 0 });
    expect(result.premiumCents).toBe(5000);
  });

  test('rejects an unsupported construction type, flood zone or deductible', () => {
    expect(() => rating.ratePolicy({ sumInsuredCents: 100, deductibleCents: 25000, property: { ...brick, construction_type: 'CLAY' }, priorClaimCount: 0 }))
      .toThrow('unsupported construction type or flood zone');
    expect(() => rating.ratePolicy({ sumInsuredCents: 100, deductibleCents: 25000, property: { ...brick, flood_zone: 'EXTREME' }, priorClaimCount: 0 }))
      .toThrow('unsupported construction type or flood zone');
    expect(() => rating.ratePolicy({ sumInsuredCents: 100, deductibleCents: 30000, property: brick, priorClaimCount: 0 }))
      .toThrow('Deductible must be one of 250.00, 500.00 or 1000.00');
  });
});

describe('referralReasons', () => {
  test('a straightforward risk needs no referral', () => {
    expect(rating.referralReasons({ sumInsuredCents: 100000000, property: brick, priorClaimCount: 0 })).toEqual([]);
  });
  test('sum insured above the referral limit is referred', () => {
    const reasons = rating.referralReasons({ sumInsuredCents: 150000001, property: brick, priorClaimCount: 0 });
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatch(/Sum insured above 1500000\.00 needs referral/);
  });
  test('a HIGH flood zone and two or more claims are each a reason', () => {
    const reasons = rating.referralReasons({ sumInsuredCents: 100, property: { ...brick, flood_zone: 'HIGH' }, priorClaimCount: 2 });
    expect(reasons).toEqual(expect.arrayContaining([
      'Property is in a HIGH flood zone',
      'Two or more claims in the last three years',
    ]));
  });
});

describe('published limits', () => {
  test('constants match the documented business rules', () => {
    expect(rating.MAX_SUM_INSURED_CENTS).toBe(500000000);
    expect(rating.REFERRAL_SUM_INSURED_CENTS).toBe(150000000);
    expect(rating.DEDUCTIBLE_OPTIONS_CENTS).toEqual([25000, 50000, 100000]);
    expect(rating.CLAIM_LOOKBACK_DAYS).toBe(1095);
  });
});
