'use strict';

const v = require('../../../server/domain/validation');

describe('text validation', () => {
  test('requireText trims and rejects blanks', () => {
    expect(v.requireText('  Ada  ', 'Name')).toBe('Ada');
    expect(() => v.requireText('   ', 'Name')).toThrow('Name is required');
    expect(() => v.requireText(undefined, 'Name')).toThrow('Name is required');
  });
  test('requireText enforces the maximum length', () => {
    expect(() => v.requireText('x'.repeat(201), 'Notes')).toThrow('Notes must be at most 200 characters');
    expect(v.requireText('x'.repeat(10), 'Notes', 10)).toHaveLength(10);
  });
  test('optionalText returns null for empty input and rejects non-text', () => {
    expect(v.optionalText('', 'Phone')).toBeNull();
    expect(v.optionalText(null, 'Phone')).toBeNull();
    expect(() => v.optionalText(42, 'Phone')).toThrow('Phone must be text');
  });
});

describe('email, username and postcode', () => {
  test('optionalEmail lower-cases valid addresses and rejects malformed ones', () => {
    expect(v.optionalEmail('Ada.Lovelace@Example.COM')).toBe('ada.lovelace@example.com');
    expect(v.optionalEmail('')).toBeNull();
    expect(() => v.optionalEmail('not-an-email')).toThrow('Email is not a valid address');
    expect(() => v.optionalEmail('a@b')).toThrow('Email is not a valid address');
  });
  test('requireUsername lower-cases and enforces the character set', () => {
    expect(v.requireUsername('Adj.Morgan')).toBe('adj.morgan');
    expect(() => v.requireUsername('ab')).toThrow('Username must be 3-40');
    expect(() => v.requireUsername('has space')).toThrow('Username must be 3-40');
    expect(() => v.requireUsername("drop'table")).toThrow('Username must be 3-40');
  });
  test('requirePostcode upper-cases and rejects invalid characters', () => {
    expect(v.requirePostcode('ab1 2cd')).toBe('AB1 2CD');
    expect(() => v.requirePostcode('AB1-2CD')).toThrow('Postcode contains invalid characters');
  });
});

describe('dates and numbers', () => {
  test('requireIsoDate and optionalIsoDate', () => {
    expect(v.requireIsoDate('2026-12-22', 'Date')).toBe('2026-12-22');
    expect(() => v.requireIsoDate('2026-13-01', 'Date')).toThrow('Date must be a date in YYYY-MM-DD format');
    expect(v.optionalIsoDate('', 'Date')).toBeNull();
  });
  test('requireInt accepts whole numbers inside the range only', () => {
    expect(v.requireInt('12', 'Count', 1, 20)).toBe(12);
    expect(v.requireInt(7, 'Count', 1, 20)).toBe(7);
    expect(() => v.requireInt('1.5', 'Count', 1, 20)).toThrow('Count must be a whole number between 1 and 20');
    expect(() => v.requireInt('21', 'Count', 1, 20)).toThrow();
    expect(() => v.requireInt('12abc', 'Count', 1, 20)).toThrow();
  });
  test('requireId rejects zero and non-numeric ids', () => {
    expect(v.requireId('3', 'Policy')).toBe(3);
    expect(() => v.requireId('0', 'Policy')).toThrow('Policy id must be a whole number');
  });
  test('requireOneOf checks membership', () => {
    expect(v.requireOneOf('CARD', 'Method', ['CARD', 'CASH'])).toBe('CARD');
    expect(() => v.requireOneOf('CRYPTO', 'Method', ['CARD', 'CASH'])).toThrow('Method must be one of: CARD, CASH');
  });
});
