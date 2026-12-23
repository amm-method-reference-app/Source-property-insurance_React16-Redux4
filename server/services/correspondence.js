'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict } = require('../errors');
const { requireId, requireText } = require('../domain/validation');
const { formatCents } = require('../domain/money');
const { nowIso } = require('../domain/dates');
const { recordAudit } = require('./audit');

/** Letter templates loaded by init. Placeholders are {{name}} and are replaced from the policy record. */
const TEMPLATES = [
  ['RENEWAL_NOTICE', 'Renewal notice',
    'Dear {{customer}},\n\nYour property policy {{policy_no}} for {{address}} ends on {{term_end}}. The renewal premium is {{premium}}. Please contact us before the end date to renew.\n\nRegards,\nPropertyInsurance Demo (synthetic training letter)'],
  ['CANCELLATION_NOTICE', 'Cancellation notice',
    'Dear {{customer}},\n\nPolicy {{policy_no}} for {{address}} has been cancelled. Any refund due will be paid separately.\n\nRegards,\nPropertyInsurance Demo (synthetic training letter)'],
  ['PAYMENT_REMINDER', 'Payment reminder',
    'Dear {{customer}},\n\nThe premium of {{premium}} for policy {{policy_no}} is outstanding. Please pay as soon as you can.\n\nRegards,\nPropertyInsurance Demo (synthetic training letter)'],
  ['COVER_CONFIRMATION', 'Cover confirmation',
    'Dear {{customer}},\n\nThis confirms cover on {{address}} under policy {{policy_no}} from {{term_start}} to {{term_end}}, sum insured {{sum_insured}}.\n\nRegards,\nPropertyInsurance Demo (synthetic training letter)'],
];

/** Replaces {{placeholders}}; an unknown placeholder is left visible so a template mistake shows. */
function fill(body, values) {
  return body.replace(/\{\{(\w+)\}\}/g, (match, key) => (Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match));
}

/**
 * Correspondence is generated from stored templates and saved as DRAFT. "Send" marks it SENT; it is
 * a local simulation and no message leaves this machine.
 */
function createCorrespondenceService({ db, clock }) {
  const now = () => nowIso(clock);

  return {
    async listTemplates(actor) {
      assertPermission(actor, 'document.read');
      return db.all('SELECT template_code, title, body FROM correspondence_templates ORDER BY template_code');
    },

    async list(actor, policyId) {
      assertPermission(actor, 'document.read');
      const id = requireId(policyId, 'Policy');
      return db.all(
        `SELECT correspondence_id, template_code, status, body, created_by, created_at, sent_at
           FROM correspondence WHERE policy_id = ? ORDER BY correspondence_id DESC LIMIT 100`,
        [id],
      );
    },

    async draft(actor, input = {}) {
      assertPermission(actor, 'correspondence.write');
      const code = requireText(input.templateCode, 'Template', 40);
      const policyId = requireId(input.policyId, 'Policy');
      let correspondenceId;
      let body;
      await db.transaction(async (tx) => {
        const template = await tx.get('SELECT * FROM correspondence_templates WHERE template_code = ?', [code]);
        if (!template) throw notFound('Template');
        const policy = await tx.get(
          `SELECT p.policy_no, p.term_start, p.term_end, p.premium_cents, p.sum_insured_cents,
                  c.full_name, pr.address_line, pr.city
             FROM policies p JOIN customers c ON c.customer_id = p.customer_id
             JOIN properties pr ON pr.property_id = p.property_id WHERE p.policy_id = ?`,
          [policyId],
        );
        if (!policy) throw notFound('Policy');
        body = fill(template.body, {
          customer: policy.full_name,
          policy_no: policy.policy_no,
          address: `${policy.address_line}, ${policy.city}`,
          term_start: policy.term_start,
          term_end: policy.term_end,
          premium: formatCents(policy.premium_cents),
          sum_insured: formatCents(policy.sum_insured_cents),
        });
        const result = await tx.run(
          "INSERT INTO correspondence (template_code, policy_id, status, body, created_by, created_at) VALUES (?, ?, 'DRAFT', ?, ?, ?)",
          [code, policyId, body, actor.username, now()],
        );
        correspondenceId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'LETTER_DRAFT', entityType: 'CORRESPONDENCE', entityId: correspondenceId, outcome: 'SUCCESS', detail: code }, clock);
      });
      return { correspondenceId, status: 'DRAFT', body };
    },

    async send(actor, correspondenceId) {
      assertPermission(actor, 'correspondence.write');
      const id = requireId(correspondenceId, 'Letter');
      let sentAt;
      await db.transaction(async (tx) => {
        const row = await tx.get('SELECT correspondence_id, status FROM correspondence WHERE correspondence_id = ?', [id]);
        if (!row) throw notFound('Letter');
        if (row.status !== 'DRAFT') throw conflict('This letter has already been sent', 'INVALID_TRANSITION');
        sentAt = now();
        await tx.run("UPDATE correspondence SET status = 'SENT', sent_at = ? WHERE correspondence_id = ?", [sentAt, id]);
        await recordAudit(tx, { actor: actor.username, action: 'LETTER_SEND', entityType: 'CORRESPONDENCE', entityId: id, outcome: 'SUCCESS', detail: 'local simulation' }, clock);
      });
      return { correspondenceId: id, status: 'SENT', sentAt };
    },
  };
}

module.exports = { createCorrespondenceService, TEMPLATES, fill };
