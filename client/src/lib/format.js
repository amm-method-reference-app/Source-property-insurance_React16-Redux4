'use strict';

/** Formats integer cents as "1,234.56". Null or undefined shows a dash. */
export function money(cents) {
  if (cents === null || cents === undefined || cents === '') return '-';
  const value = Math.round(Number(cents));
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const whole = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${whole}.${String(absolute % 100).padStart(2, '0')}`;
}

/** Short display for a nullable value. */
export function text(value) {
  return value === null || value === undefined || value === '' ? '-' : String(value);
}

/** Builds a permission predicate for the signed-in user. */
export function can(user, permission) {
  return Boolean(user && Array.isArray(user.permissions) && user.permissions.includes(permission));
}

/** Converts an error from the API layer into a message safe to show. */
export function errorText(err) {
  return (err && err.message) || 'Something went wrong. Please try again.';
}
