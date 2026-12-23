'use strict';

const { conflict } = require('../errors');

const POLICY_STATUSES = ['QUOTED', 'REFERRED', 'DECLINED', 'BOUND', 'CANCELLED', 'EXPIRED'];
const CLAIM_STATUSES = ['OPEN', 'ASSIGNED', 'RESERVED', 'FRAUD_REVIEW', 'SETTLED', 'CLOSED', 'DENIED'];
const CLAIM_CAUSES = ['FIRE', 'WATER', 'THEFT', 'STORM', 'SUBSIDENCE', 'FLOOD', 'OTHER'];
const INVOICE_STATUSES = ['OPEN', 'OVERDUE', 'PAID', 'VOID'];
const PAYMENT_METHODS = ['CARD', 'BANK', 'CHEQUE', 'CASH'];

const POLICY_TRANSITIONS = {
  QUOTED: ['BOUND', 'DECLINED'],
  REFERRED: ['QUOTED', 'DECLINED'],
  BOUND: ['CANCELLED', 'EXPIRED'],
  CANCELLED: ['BOUND'],
  DECLINED: [],
  EXPIRED: [],
};

const CLAIM_TRANSITIONS = {
  OPEN: ['ASSIGNED', 'DENIED', 'FRAUD_REVIEW'],
  ASSIGNED: ['ASSIGNED', 'RESERVED', 'DENIED', 'FRAUD_REVIEW'],
  RESERVED: ['RESERVED', 'ASSIGNED', 'SETTLED', 'DENIED', 'FRAUD_REVIEW'],
  FRAUD_REVIEW: ['OPEN', 'ASSIGNED', 'RESERVED', 'DENIED'],
  SETTLED: ['CLOSED'],
  CLOSED: [],
  DENIED: [],
};

function canTransition(map, from, to) {
  return (map[from] || []).includes(to);
}

function assertPolicyTransition(from, to) {
  if (!canTransition(POLICY_TRANSITIONS, from, to)) {
    throw conflict(`A policy cannot move from ${from} to ${to}`, 'INVALID_TRANSITION');
  }
}

function assertClaimTransition(from, to) {
  if (!canTransition(CLAIM_TRANSITIONS, from, to)) {
    throw conflict(`A claim cannot move from ${from} to ${to}`, 'INVALID_TRANSITION');
  }
}

module.exports = {
  POLICY_STATUSES,
  CLAIM_STATUSES,
  CLAIM_CAUSES,
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  POLICY_TRANSITIONS,
  CLAIM_TRANSITIONS,
  canTransition,
  assertPolicyTransition,
  assertClaimTransition,
};
