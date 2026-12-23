'use strict';

import { can } from './format';

// Navigation items shown to each user. A view is listed only when the user holds at least one
// of its permissions; the API still enforces every permission on each request.
export const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', anyOf: [] },
  { key: 'customers', label: 'Customers', anyOf: ['customer.read'] },
  { key: 'policies', label: 'Policies', anyOf: ['policy.read'] },
  { key: 'claims', label: 'Claims', anyOf: ['claim.read'] },
  { key: 'billing', label: 'Billing', anyOf: ['billing.read'] },
  { key: 'underwriting', label: 'Underwriting', anyOf: ['underwriting.read'] },
  { key: 'reinsurance', label: 'Reinsurance', anyOf: ['reinsurance.read'] },
  { key: 'documents', label: 'Documents', anyOf: ['document.read'] },
  { key: 'workflow', label: 'Tasks and diary', anyOf: ['workflow.use'] },
  { key: 'reports', label: 'Reports', anyOf: ['report.read'] },
  { key: 'admin', label: 'Administration', anyOf: ['admin.users', 'audit.read', 'jobs.run', 'config.read'] },
  { key: 'account', label: 'My password', anyOf: [] },
];

export function visibleNavItems(user) {
  return NAV_ITEMS.filter((item) => item.anyOf.length === 0 || item.anyOf.some((p) => can(user, p)));
}
