'use strict';

const dates = require('../../../server/domain/dates');

describe('ISO date parsing', () => {
  test('accepts real calendar dates', () => {
    expect(dates.isIsoDate('2026-12-22')).toBe(true);
    expect(dates.isIsoDate('2028-02-29')).toBe(true);
  });
  test('rejects impossible dates and other formats', () => {
    expect(dates.isIsoDate('2026-02-30')).toBe(false);
    expect(dates.isIsoDate('2027-02-29')).toBe(false);
    expect(dates.isIsoDate('22/12/2026')).toBe(false);
    expect(dates.isIsoDate('2026-12-22T00:00:00Z')).toBe(false);
    expect(dates.isIsoDate(null)).toBe(false);
  });
});

describe('date arithmetic', () => {
  test('addDays crosses month and year boundaries', () => {
    expect(dates.addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dates.addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  test('addDays rejects an invalid input', () => {
    expect(() => dates.addDays('2026-02-30', 1)).toThrow('Invalid ISO date');
  });
  test('daysBetween is signed', () => {
    expect(dates.daysBetween('2026-01-01', '2026-01-31')).toBe(30);
    expect(dates.daysBetween('2026-01-31', '2026-01-01')).toBe(-30);
  });
  test('daysBetween rejects an invalid pair', () => {
    expect(() => dates.daysBetween('nope', '2026-01-01')).toThrow('Invalid ISO date pair');
  });
  test('addMinutes adds to a timestamp', () => {
    expect(dates.addMinutes('2026-12-22T09:00:00.000Z', 30)).toBe('2026-12-22T09:30:00.000Z');
  });
});

describe('clock-driven helpers', () => {
  const clock = () => new Date('2026-12-22T23:30:00.000Z');
  test('todayIso and nowIso read the injected clock', () => {
    expect(dates.todayIso(clock)).toBe('2026-12-22');
    expect(dates.nowIso(clock)).toBe('2026-12-22T23:30:00.000Z');
  });
});
