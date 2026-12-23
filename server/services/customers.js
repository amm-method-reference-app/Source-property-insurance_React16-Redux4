'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict } = require('../errors');
const { requireText, optionalText, optionalEmail, optionalIsoDate, requireId, requireInt, requireOneOf, requirePostcode } = require('../domain/validation');
const { recordAudit } = require('./audit');

const CONSTRUCTIONS = ['BRICK', 'TIMBER', 'STEEL', 'MIXED'];
const FLOOD_ZONES = ['LOW', 'MEDIUM', 'HIGH'];

/** Next CUSnnnnn number. Must run inside the write transaction that inserts the row. */
async function nextCustomerNo(tx) {
  const row = await tx.get("SELECT COALESCE(MAX(CAST(SUBSTR(customer_no, 4) AS INTEGER)), 0) AS n FROM customers");
  return `CUS${String(row.n + 1).padStart(5, '0')}`;
}

function createCustomerService({ db, config, clock }) {
  const now = () => clock().toISOString();

  return {
    /** Bounded search over name, customer number, or email. `query` is always a bound parameter. */
    async search(actor, query, limit) {
      assertPermission(actor, 'customer.read');
      const text = typeof query === 'string' ? query.trim() : '';
      const max = Math.min(Number(limit) || config.searchResultLimit, config.searchResultLimit);
      const like = `%${text.replace(/[%_]/g, '')}%`;
      return db.all(
        `SELECT customer_id, customer_no, full_name, email, phone
           FROM customers
          WHERE full_name LIKE ? OR customer_no LIKE ? OR email LIKE ?
          ORDER BY full_name
          LIMIT ?`,
        [like, like, like, max],
      );
    },

    async get(actor, customerId) {
      assertPermission(actor, 'customer.read');
      const id = requireId(customerId, 'Customer');
      const customer = await db.get('SELECT * FROM customers WHERE customer_id = ?', [id]);
      if (!customer) throw notFound('Customer');
      const properties = await db.all('SELECT * FROM properties WHERE customer_id = ? ORDER BY property_id', [id]);
      const policies = await db.all(
        `SELECT policy_id, policy_no, status, term_start, term_end, premium_cents
           FROM policies WHERE customer_id = ? ORDER BY policy_id DESC`,
        [id],
      );
      return { customer, properties, policies };
    },

    /** Creates a customer; a duplicate e-mail for another customer is rejected before insert. */
    async create(actor, input) {
      assertPermission(actor, 'customer.write');
      const fullName = requireText(input.fullName, 'Full name', 120);
      const email = optionalEmail(input.email);
      const phone = optionalText(input.phone, 'Phone', 30);
      const dateOfBirth = optionalIsoDate(input.dateOfBirth, 'Date of birth');
      if (email) {
        const dup = await db.get('SELECT customer_id FROM customers WHERE email = ?', [email]);
        if (dup) throw conflict('Another customer already uses this email address', 'DUPLICATE_CUSTOMER');
      }
      let customerId;
      let customerNo;
      await db.transaction(async (tx) => {
        customerNo = await nextCustomerNo(tx);
        const result = await tx.run(
          `INSERT INTO customers (customer_no, full_name, email, phone, date_of_birth, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [customerNo, fullName, email, phone, dateOfBirth, now()],
        );
        customerId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'CUSTOMER_CREATE', entityType: 'CUSTOMER', entityId: customerId, outcome: 'SUCCESS' }, clock);
      });
      return { customerId, customerNo };
    },

    async update(actor, customerId, input) {
      assertPermission(actor, 'customer.write');
      const id = requireId(customerId, 'Customer');
      const existing = await db.get('SELECT * FROM customers WHERE customer_id = ?', [id]);
      if (!existing) throw notFound('Customer');
      const fullName = requireText(input.fullName, 'Full name', 120);
      const email = optionalEmail(input.email);
      const phone = optionalText(input.phone, 'Phone', 30);
      if (email) {
        const dup = await db.get('SELECT customer_id FROM customers WHERE email = ? AND customer_id <> ?', [email, id]);
        if (dup) throw conflict('Another customer already uses this email address', 'DUPLICATE_CUSTOMER');
      }
      await db.transaction(async (tx) => {
        await tx.run('UPDATE customers SET full_name = ?, email = ?, phone = ? WHERE customer_id = ?', [fullName, email, phone, id]);
        await recordAudit(tx, { actor: actor.username, action: 'CUSTOMER_UPDATE', entityType: 'CUSTOMER', entityId: id, outcome: 'SUCCESS' }, clock);
      });
      return { customerId: id };
    },

    /** Adds a property after checking the same address is not already recorded for this customer. */
    async addProperty(actor, customerId, input) {
      assertPermission(actor, 'customer.write');
      const id = requireId(customerId, 'Customer');
      const customer = await db.get('SELECT customer_id FROM customers WHERE customer_id = ?', [id]);
      if (!customer) throw notFound('Customer');
      const addressLine = requireText(input.addressLine, 'Address', 120);
      const city = requireText(input.city, 'City', 60);
      const postcode = requirePostcode(input.postcode);
      const constructionType = requireOneOf(input.constructionType, 'Construction type', CONSTRUCTIONS);
      const yearBuilt = requireInt(input.yearBuilt, 'Year built', 1800, 2100);
      const floodZone = requireOneOf(input.floodZone, 'Flood zone', FLOOD_ZONES);
      const dup = await db.get(
        'SELECT property_id FROM properties WHERE customer_id = ? AND address_line = ? AND postcode = ?',
        [id, addressLine, postcode],
      );
      if (dup) throw conflict('This customer already has a property at that address', 'DUPLICATE_PROPERTY');
      let propertyId;
      await db.transaction(async (tx) => {
        const result = await tx.run(
          `INSERT INTO properties (customer_id, address_line, city, postcode, construction_type, year_built, flood_zone)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, addressLine, city, postcode, constructionType, yearBuilt, floodZone],
        );
        propertyId = result.lastID;
        await recordAudit(tx, { actor: actor.username, action: 'PROPERTY_CREATE', entityType: 'PROPERTY', entityId: propertyId, outcome: 'SUCCESS' }, clock);
      });
      return { propertyId };
    },
  };
}

module.exports = { createCustomerService, CONSTRUCTIONS, FLOOD_ZONES };
