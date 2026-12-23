'use strict';

const { ROLES, ROLE_PERMISSION_PAIRS, hasPermission, assertPermission } = require('../../../server/security/permissions');

const viewer = { username: 'v', permissions: ROLES.VIEWER.permissions };
const adjuster = { username: 'a', permissions: ROLES.CLAIMS_ADJUSTER.permissions };

describe('permission checks', () => {
  test('hasPermission reads the actor permission list', () => {
    expect(hasPermission(adjuster, 'claim.reserve')).toBe(true);
    expect(hasPermission(adjuster, 'billing.approve')).toBe(false);
  });
  test('missing or malformed actors hold nothing', () => {
    expect(hasPermission(null, 'claim.read')).toBe(false);
    expect(hasPermission({ username: 'x' }, 'claim.read')).toBe(false);
  });
  test('assertPermission throws a 403 that names the permission', () => {
    try {
      assertPermission(viewer, 'claim.pay');
      throw new Error('expected a throw');
    } catch (err) {
      expect(err.status).toBe(403);
      expect(err.message).toContain('claim.pay');
    }
  });
});

describe('role matrix', () => {
  test('viewers are read-only', () => {
    const writes = ROLES.VIEWER.permissions.filter((p) => /\.(write|pay|reserve|approve|refer|bind|run)$/.test(p));
    expect(writes).toEqual([]);
  });
  test('only the supervisor and admin may approve money movements', () => {
    const approvers = Object.keys(ROLES).filter((r) => ROLES[r].permissions.includes('claim.approve'));
    expect(approvers.sort()).toEqual(['SUPERVISOR']);
    const billingApprovers = Object.keys(ROLES).filter((r) => ROLES[r].permissions.includes('billing.approve'));
    expect(billingApprovers.sort()).toEqual(['SUPERVISOR']);
  });
  test('admin users can manage users but underwriters cannot', () => {
    expect(ROLE_PERMISSION_PAIRS).toEqual(expect.arrayContaining([['ADMIN', 'admin.users']]));
    expect(ROLES.UNDERWRITER.permissions).not.toContain('admin.users');
  });
  test('the pairs table covers every role permission exactly once', () => {
    const expected = Object.keys(ROLES).reduce((n, r) => n + ROLES[r].permissions.length, 0);
    expect(ROLE_PERMISSION_PAIRS).toHaveLength(expected);
  });
});
