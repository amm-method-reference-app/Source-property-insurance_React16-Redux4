'use strict';

const { badRequest } = require('../errors');
const { isIsoDate } = require('./dates');

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME = /^[a-z0-9._-]{3,40}$/i;
const POSTCODE = /^[A-Z0-9 ]{3,8}$/i;

function limitText(text, field, max) {
  if (text.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return text;
}

function requireText(value, field, max = 200) {
  if (typeof value !== 'string' || value.trim() === '') throw badRequest(`${field} is required`);
  return limitText(value.trim(), field, max);
}

function optionalText(value, field, max = 200) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be text`);
  return limitText(value.trim(), field, max);
}

function optionalEmail(value, field = 'Email') {
  const text = optionalText(value, field, 120);
  if (text === null) return null;
  if (!EMAIL.test(text)) throw badRequest(`${field} is not a valid address`);
  return text.toLowerCase();
}

function requireIsoDate(value, field) {
  if (!isIsoDate(value)) throw badRequest(`${field} must be a date in YYYY-MM-DD format`);
  return value;
}

function optionalIsoDate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  return requireIsoDate(value, field);
}

function requireInt(value, field, min, max) {
  let parsed = NaN;
  if (typeof value === 'number') parsed = value;
  else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw badRequest(`${field} must be a whole number between ${min} and ${max}`);
  }
  return parsed;
}

function requireId(value, field) {
  return requireInt(value, `${field} id`, 1, Number.MAX_SAFE_INTEGER);
}

function requireOneOf(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw badRequest(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function requireUsername(value) {
  if (typeof value !== 'string' || !USERNAME.test(value.trim())) {
    throw badRequest('Username must be 3-40 letters, digits, dots, dashes or underscores');
  }
  return value.trim().toLowerCase();
}

function requirePostcode(value) {
  const text = requireText(value, 'Postcode', 8);
  if (!POSTCODE.test(text)) throw badRequest('Postcode contains invalid characters');
  return text.toUpperCase();
}

module.exports = {
  requireText,
  optionalText,
  optionalEmail,
  requireIsoDate,
  optionalIsoDate,
  requireInt,
  requireId,
  requireOneOf,
  requireUsername,
  requirePostcode,
};
