'use strict';

const { sanitize } = require('../logging/logger');

/**
 * Appends one audit row. `runner` is either the Database or a transaction handle, so the
 * audit entry commits or rolls back together with the business change it describes.
 */
async function recordAudit(runner, { actor, action, entityType, entityId, outcome, detail = '' }, clock) {
  const safeDetail = typeof detail === 'string' ? detail : JSON.stringify(sanitize(detail));
  await runner.run(
    `INSERT INTO audit_log (occurred_at, actor, action, entity_type, entity_id, outcome, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [clock().toISOString(), actor || 'anonymous', action, entityType, String(entityId), outcome, safeDetail.slice(0, 500)],
  );
}

function createAuditService({ db, clock }) {
  return {
    /** Paged audit search; filters are optional and all values are bound parameters. */
    async search(actor, filters = {}) {
      const where = [];
      const params = [];
      if (filters.actor) {
        where.push('actor = ?');
        params.push(filters.actor);
      }
      if (filters.action) {
        where.push('action = ?');
        params.push(filters.action);
      }
      if (filters.outcome) {
        where.push('outcome = ?');
        params.push(filters.outcome);
      }
      const sql = `SELECT audit_id, occurred_at, actor, action, entity_type, entity_id, outcome, detail
                   FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                   ORDER BY audit_id DESC LIMIT ?`;
      params.push(Math.min(Number(filters.limit) || 100, 500));
      return db.all(sql, params);
    },
    record: (entry) => recordAudit(db, Object.assign({}, entry), clock),
  };
}

module.exports = { createAuditService, recordAudit };
