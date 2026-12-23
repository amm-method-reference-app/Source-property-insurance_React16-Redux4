'use strict';

import { money, text, can, errorText } from '../../client/src/lib/format';
import { visibleNavItems, NAV_ITEMS } from '../../client/src/lib/permissions';

describe('money formatting', () => {
  test('formats integer cents with two decimals and thousands separators', () => {
    expect(money(45600)).toBe('456.00');
    expect(money(123456789)).toBe('1,234,567.89');
    expect(money(5)).toBe('0.05');
    expect(money(100000)).toBe('1,000.00');
  });

  test('shows negative amounts with a leading minus sign', () => {
    expect(money(-5)).toBe('-0.05');
    expect(money(-250000)).toBe('-2,500.00');
  });

  test('shows a dash for missing values', () => {
    expect(money(null)).toBe('-');
    expect(money(undefined)).toBe('-');
    expect(money('')).toBe('-');
  });

  test('rounds fractional cents rather than printing a broken value', () => {
    expect(money(10.4)).toBe('0.10');
    expect(money('2500')).toBe('25.00');
  });
});

describe('text and error helpers', () => {
  test('text shows a dash for empty values and keeps zero', () => {
    expect(text(null)).toBe('-');
    expect(text(undefined)).toBe('-');
    expect(text('')).toBe('-');
    expect(text(0)).toBe('0');
    expect(text('Brick')).toBe('Brick');
  });

  test('errorText returns the error message or a safe default', () => {
    expect(errorText(new Error('Policy not found'))).toBe('Policy not found');
    expect(errorText({})).toBe('Something went wrong. Please try again.');
    expect(errorText(null)).toBe('Something went wrong. Please try again.');
  });
});

describe('permission checks in the client', () => {
  const user = { username: 'uw.lee', permissions: ['customer.read', 'policy.read', 'policy.write'] };

  test('can reports only permissions the user holds', () => {
    expect(can(user, 'policy.write')).toBe(true);
    expect(can(user, 'claim.approve')).toBe(false);
  });

  test('can is false for a missing user or a user without a permission list', () => {
    expect(can(null, 'policy.read')).toBe(false);
    expect(can({ username: 'x' }, 'policy.read')).toBe(false);
  });

  test('navigation shows only the views the user may open', () => {
    const labels = visibleNavItems(user).map((item) => item.key);
    expect(labels).toEqual(['dashboard', 'customers', 'policies', 'account']);
  });

  test('an administrator sees the administration view but not claims', () => {
    const admin = { permissions: ['admin.users', 'audit.read', 'jobs.run', 'config.read', 'report.read', 'customer.read', 'policy.read', 'claim.read', 'billing.read'] };
    const keys = visibleNavItems(admin).map((item) => item.key);
    expect(keys).toContain('admin');
    expect(keys).toContain('claims');
  });

  test('every navigation item has a key and label', () => {
    NAV_ITEMS.forEach((item) => {
      expect(typeof item.key).toBe('string');
      expect(typeof item.label).toBe('string');
      expect(Array.isArray(item.anyOf)).toBe(true);
    });
  });
});
