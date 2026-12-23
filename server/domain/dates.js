'use strict';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

/** Parses YYYY-MM-DD strictly (rejects 2026-02-30). Returns a UTC Date or null. */
function parseIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

function isIsoDate(value) {
  return parseIsoDate(value) !== null;
}

function todayIso(clock = () => new Date()) {
  return clock().toISOString().slice(0, 10);
}

function nowIso(clock = () => new Date()) {
  return clock().toISOString();
}

function addDays(isoDate, days) {
  const date = parseIsoDate(isoDate);
  if (!date) throw new Error(`Invalid ISO date: ${isoDate}`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole days from `fromIso` to `toIso` (negative when `toIso` is earlier). */
function daysBetween(fromIso, toIso) {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (!from || !to) throw new Error(`Invalid ISO date pair: ${fromIso}, ${toIso}`);
  return Math.round((to - from) / DAY_MS);
}

function addMinutes(isoTimestamp, minutes) {
  return new Date(Date.parse(isoTimestamp) + minutes * 60000).toISOString();
}

module.exports = {
  parseIsoDate,
  isIsoDate,
  todayIso,
  nowIso,
  addDays,
  daysBetween,
  addMinutes,
};
