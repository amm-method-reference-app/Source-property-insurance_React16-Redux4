'use strict';

const { forbidden } = require('../errors');

/**
 * Role-to-permission matrix. This constant seeds the role_permissions table; at runtime
 * the database rows are the authority, loaded for each session by the auth service.
 */
const ROLES = {
  ADMIN: {
    name: 'System administrator',
    permissions: ['admin.users', 'audit.read', 'jobs.run', 'config.read', 'report.read',
      'customer.read', 'policy.read', 'claim.read', 'billing.read',
      'underwriting.read', 'reinsurance.read', 'document.read', 'workflow.use'],
  },
  UNDERWRITER: {
    name: 'Underwriter',
    permissions: ['customer.read', 'customer.write', 'policy.read', 'policy.write',
      'policy.refer', 'policy.bind', 'report.read', 'underwriting.read', 'moratorium.manage',
      'rating.manage', 'document.read', 'document.write', 'correspondence.write', 'workflow.use'],
  },
  CLAIMS_ADJUSTER: {
    name: 'Claims adjuster',
    permissions: ['customer.read', 'customer.write', 'policy.read', 'claim.read', 'claim.write',
      'claim.reserve', 'claim.pay', 'report.read', 'document.read', 'document.write',
      'correspondence.write', 'workflow.use'],
  },
  BILLING_CLERK: {
    name: 'Billing clerk',
    permissions: ['customer.read', 'policy.read', 'claim.read', 'billing.read', 'billing.write',
      'report.read', 'document.read', 'workflow.use'],
  },
  SUPERVISOR: {
    name: 'Claims and billing supervisor',
    permissions: ['customer.read', 'customer.write', 'policy.read', 'policy.write', 'policy.refer',
      'policy.bind', 'claim.read', 'claim.write', 'claim.reserve', 'claim.pay', 'claim.approve',
      'billing.read', 'billing.write', 'billing.approve', 'report.read', 'audit.read', 'jobs.run',
      'underwriting.read', 'moratorium.manage', 'rating.manage', 'reinsurance.read', 'treaty.manage',
      'document.read', 'document.write', 'correspondence.write', 'workflow.use'],
  },
  VIEWER: {
    name: 'Read-only viewer',
    permissions: ['customer.read', 'policy.read', 'claim.read', 'billing.read', 'report.read',
      'underwriting.read', 'reinsurance.read', 'document.read'],
  },
};

const ROLE_PERMISSION_PAIRS = Object.keys(ROLES).reduce((pairs, role) => {
  ROLES[role].permissions.forEach((permission) => pairs.push([role, permission]));
  return pairs;
}, []);

function hasPermission(actor, permission) {
  return Boolean(actor && Array.isArray(actor.permissions) && actor.permissions.includes(permission));
}

function assertPermission(actor, permission) {
  if (!hasPermission(actor, permission)) {
    throw forbidden(`You do not have permission to perform this action (${permission})`);
  }
}

module.exports = { ROLES, ROLE_PERMISSION_PAIRS, hasPermission, assertPermission };
