'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function readNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Environment variable ${name} must be a number`);
  }
  return value;
}

function readString(name, fallback) {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}

/**
 * Builds the runtime configuration from environment variables (see .env.example).
 * Nothing secret is hard-coded: the demo passwords are generated at seed time.
 */
function loadConfig(overrides = {}) {
  const config = {
    root: ROOT,
    host: readString('APP_HOST', '127.0.0.1'),
    port: readNumber('APP_PORT', 3000),
    dbPath: path.resolve(ROOT, readString('DB_PATH', 'data/demo.sqlite')),
    sessionIdleMinutes: readNumber('SESSION_IDLE_MINUTES', 30),
    lockoutThreshold: readNumber('LOCKOUT_THRESHOLD', 5),
    lockoutMinutes: readNumber('LOCKOUT_MINUTES', 15),
    refundApprovalThresholdCents: readNumber('REFUND_APPROVAL_THRESHOLD_CENTS', 50000),
    claimPaymentApprovalThresholdCents: readNumber('CLAIM_PAYMENT_APPROVAL_THRESHOLD_CENTS', 500000),
    searchResultLimit: readNumber('SEARCH_RESULT_LIMIT', 100),
    renewalWindowDays: readNumber('RENEWAL_WINDOW_DAYS', 60),
    jobsEnabled: readString('JOBS_ENABLED', 'true') === 'true',
    jobIntervalMinutes: readNumber('JOB_INTERVAL_MINUTES', 60),
    logDir: path.resolve(ROOT, readString('LOG_DIR', 'logs')),
    clientDistDir: path.resolve(ROOT, 'dist'),
    passwordMinLength: 10,
    databaseTitle: 'PropertyInsurance-DEMO-LOCAL',
  };
  return Object.assign(config, overrides);
}

module.exports = { loadConfig, ROOT };
