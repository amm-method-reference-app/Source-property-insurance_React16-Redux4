'use strict';

/** Removes spaces and upper-cases a postcode so prefixes compare the same way they were stored. */
function normalisePostcode(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}

/**
 * Returns the first moratorium that blocks new business for a property on a term start date, or
 * null. A moratorium with a postcode prefix matches properties whose postcode starts with it; one
 * with a flood zone matches that zone; when both are set, both must match. Rows are expected to
 * be active; the caller filters by date.
 */
function findBlockingMoratorium(moratoriums, property) {
  const postcode = normalisePostcode(property.postcode);
  return (moratoriums || []).find((m) => {
    const prefixOk = !m.postcode_prefix || postcode.startsWith(normalisePostcode(m.postcode_prefix));
    const zoneOk = !m.flood_zone || m.flood_zone === property.flood_zone;
    return prefixOk && zoneOk;
  }) || null;
}

module.exports = { findBlockingMoratorium, normalisePostcode };
