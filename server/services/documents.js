'use strict';

const crypto = require('crypto');
const { assertPermission } = require('../security/permissions');
const { notFound, unprocessable, AppError } = require('../errors');
const { requireId, requireText, requireOneOf } = require('../domain/validation');
const { nowIso } = require('../domain/dates');
const { recordAudit } = require('./audit');

const MAX_BYTES = 2 * 1024 * 1024;
const CONTENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'];
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/;

/** Magic-number checks so a file cannot be stored under a type it does not match. */
function looksLike(bytes, contentType) {
  if (contentType === 'application/pdf') return bytes.slice(0, 5).toString('latin1') === '%PDF-';
  if (contentType === 'image/png') return bytes.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === 'image/jpeg') return bytes.slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (contentType === 'text/plain') return !bytes.includes(0);
  return false;
}

/**
 * Synthetic document store. Files are kept in the database as base64 with a SHA-256 digest, so
 * backup and restore move one file. Uploads are checked for size, declared type and content.
 * Names are restricted to a safe character set and never used as filesystem paths.
 */
function createDocumentService({ db, config, clock }) {
  const now = () => nowIso(clock);

  return {
    async list(actor, scope) {
      assertPermission(actor, 'document.read');
      const where = [];
      const params = [];
      if (scope.customerId) { where.push('customer_id = ?'); params.push(requireId(scope.customerId, 'Customer')); }
      if (scope.policyId) { where.push('policy_id = ?'); params.push(requireId(scope.policyId, 'Policy')); }
      if (scope.claimId) { where.push('claim_id = ?'); params.push(requireId(scope.claimId, 'Claim')); }
      if (where.length === 0) throw unprocessable('Choose a customer, policy or claim to list documents for');
      return db.all(
        `SELECT document_id, document_no, customer_id, policy_id, claim_id, title, file_name, content_type,
                size_bytes, sha256, uploaded_by, uploaded_at
           FROM documents WHERE ${where.join(' AND ')} ORDER BY document_id DESC LIMIT 200`,
        params,
      );
    },

    async upload(actor, input = {}) {
      assertPermission(actor, 'document.write');
      const title = requireText(input.title, 'Title', 120);
      const fileName = requireText(input.fileName, 'File name', 100);
      if (!FILE_NAME.test(fileName)) throw unprocessable('File name may only contain letters, digits, spaces and . _ ( ) -');
      const contentType = requireOneOf(input.contentType, 'Content type', CONTENT_TYPES);
      if (typeof input.contentBase64 !== 'string' || input.contentBase64.length === 0) throw unprocessable('No file content was received');
      const bytes = Buffer.from(input.contentBase64, 'base64');
      if (bytes.length === 0) throw unprocessable('The file is empty');
      if (bytes.length > MAX_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', 'Files must be 2 MB or smaller');
      if (!looksLike(bytes, contentType)) throw unprocessable('The file content does not match its declared type');
      const customerId = input.customerId ? requireId(input.customerId, 'Customer') : null;
      const policyId = input.policyId ? requireId(input.policyId, 'Policy') : null;
      const claimId = input.claimId ? requireId(input.claimId, 'Claim') : null;
      if (!customerId && !policyId && !claimId) throw unprocessable('Attach the document to a customer, policy or claim');
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      let documentId;
      let documentNo;
      await db.transaction(async (tx) => {
        if (customerId && !(await tx.get('SELECT 1 FROM customers WHERE customer_id = ?', [customerId]))) throw notFound('Customer');
        if (policyId && !(await tx.get('SELECT 1 FROM policies WHERE policy_id = ?', [policyId]))) throw notFound('Policy');
        if (claimId && !(await tx.get('SELECT 1 FROM claims WHERE claim_id = ?', [claimId]))) throw notFound('Claim');
        const seq = await tx.get('SELECT COALESCE(MAX(document_id), 0) + 1 AS n FROM documents');
        documentNo = `DOC${String(seq.n).padStart(6, '0')}`;
        const result = await tx.run(
          `INSERT INTO documents (document_no, customer_id, policy_id, claim_id, title, file_name, content_type,
             size_bytes, sha256, content_b64, uploaded_by, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [documentNo, customerId, policyId, claimId, title, fileName, contentType, bytes.length, sha256,
            bytes.toString('base64'), actor.username, now()],
        );
        documentId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'DOCUMENT_UPLOAD', entityType: 'DOCUMENT', entityId: documentNo, outcome: 'SUCCESS', detail: `bytes=${bytes.length}` }, clock);
      });
      return { documentId, documentNo, sha256 };
    },

    /** Returns the stored bytes after re-checking the digest, so a corrupted row is reported. */
    async content(actor, documentId) {
      assertPermission(actor, 'document.read');
      const id = requireId(documentId, 'Document');
      const row = await db.get('SELECT * FROM documents WHERE document_id = ?', [id]);
      if (!row) throw notFound('Document');
      const bytes = Buffer.from(row.content_b64, 'base64');
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
        throw new AppError(500, 'INTEGRITY', 'The stored document does not match its recorded checksum');
      }
      return { bytes, contentType: row.content_type, fileName: row.file_name };
    },
  };
}

module.exports = { createDocumentService, looksLike, MAX_BYTES, CONTENT_TYPES };
