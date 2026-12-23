'use strict';

const crypto = require('crypto');
const { hashPassword } = require('../security/password');
const { ratePolicy, referralReasons } = require('../domain/rating');
const { addDays, daysBetween } = require('../domain/dates');
const { unearnedPremium } = require('../domain/money');
const { assertDemoDatabase } = require('./init');

/** Fixed anchor date so the synthetic history is reproducible. */
const SEED_AS_OF = '2026-12-22';
const SEED_RANDOM = 20261222;

const USERS = [
  ['admin', 'Avery Admin', 'ADMIN'],
  ['uw.lee', 'Jordan Lee', 'UNDERWRITER'],
  ['uw.patel', 'Priya Patel', 'UNDERWRITER'],
  ['adj.morgan', 'Sam Morgan', 'CLAIMS_ADJUSTER'],
  ['adj.khan', 'Aisha Khan', 'CLAIMS_ADJUSTER'],
  ['adj.ito', 'Kenji Ito', 'CLAIMS_ADJUSTER'],
  ['bill.garcia', 'Lucia Garcia', 'BILLING_CLERK'],
  ['bill.chen', 'Wei Chen', 'BILLING_CLERK'],
  ['sup.novak', 'Petra Novak', 'SUPERVISOR'],
  ['viewer.okafor', 'Chidi Okafor', 'VIEWER'],
];

const FIRST_NAMES = ['Amelia', 'Ben', 'Chloe', 'Daniel', 'Elena', 'Farid', 'Grace', 'Hamid', 'Isla',
  'Jamal', 'Keira', 'Liam', 'Maya', 'Noah', 'Olivia', 'Pavel', 'Quinn', 'Rosa', 'Samir', 'Tara'];
const LAST_NAMES = ['Abbott', 'Bennett', 'Carver', 'Dawson', 'Ellis', 'Fleet', 'Gordon', 'Hale',
  'Ibrahim', 'Jensen', 'Kaur', 'Lowe', 'Mercer', 'Nolan', 'Okoro', 'Park', 'Quayle', 'Reyes', 'Shaw', 'Turner'];
const STREETS = ['Harbour Road', 'Mill Lane', 'Kings Crescent', 'Orchard Way', 'Station Street',
  'Chapel Gardens', 'Willow Close', 'Ferry Row', 'Bridge Street', 'Quarry Hill'];
const CITIES = ['Northvale', 'Easton Ford', 'Brackenmoor', 'Saltmarsh', 'Eastfield'];
const CONSTRUCTIONS = ['BRICK', 'BRICK', 'BRICK', 'TIMBER', 'STEEL', 'MIXED'];
const FLOOD_ZONES = ['LOW', 'LOW', 'LOW', 'MEDIUM', 'HIGH'];
const DEDUCTIBLES = [25000, 50000, 50000, 100000];
const CAUSES = ['FIRE', 'WATER', 'THEFT', 'STORM', 'SUBSIDENCE', 'FLOOD', 'OTHER'];
const CLAIM_CYCLE = ['OPEN', 'ASSIGNED', 'RESERVED', 'FRAUD_REVIEW', 'SETTLED', 'CLOSED', 'DENIED'];

/** mulberry32: small deterministic PRNG so every seed run produces identical rows. */
function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)];
}

function between(rand, min, max) {
  return min + Math.floor(rand() * (max - min + 1));
}

function pad(n, width) {
  return String(n).padStart(width, '0');
}

async function insert(tx, table, row) {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
  const result = await tx.run(sql, columns.map((c) => row[c]));
  return result.lastID;
}

/**
 * Loads the synthetic demo dataset into an empty, marked demo database.
 * Returns the generated demo passwords (null when `initialPassword` was supplied) so the
 * caller can write them to a git-ignored credentials file once.
 */
async function seedDemoData(db, options = {}) {
  await assertDemoDatabase(db);
  const existing = await db.get('SELECT COUNT(*) AS n FROM users');
  if (existing.n > 0) {
    throw new Error('Refusing to seed: the database already holds users. Reset the demo database first.');
  }
  const rand = prng(SEED_RANDOM);
  const asOf = SEED_AS_OF;
  const createdAt = `${asOf}T08:00:00.000Z`;

  // Each demo user gets a random password, hashed with its own salt. The plain text is
  // returned once to the caller for a git-ignored credentials file and is never logged.
  const passwords = {};
  const userHashes = [];
  for (let i = 0; i < USERS.length; i += 1) {
    const [username] = USERS[i];
    const password = randomPassword();
    passwords[username] = password;
    userHashes.push(await hashPassword(password));
  }

  await db.transaction(async (tx) => {
    const userIds = {};
    for (let i = 0; i < USERS.length; i += 1) {
      const [username, fullName, role] = USERS[i];
      userIds[username] = await insert(tx, 'users', {
        username,
        full_name: fullName,
        role_code: role,
        password_hash: userHashes[i],
        is_active: 1,
        must_change_password: 0,
        failed_attempts: 0,
        locked_until: null,
        created_at: createdAt,
      });
    }

    // Customers and properties
    const customerIds = [];
    for (let i = 0; i < 100; i += 1) {
      const first = FIRST_NAMES[i % FIRST_NAMES.length];
      const last = LAST_NAMES[Math.floor(i / FIRST_NAMES.length) % LAST_NAMES.length];
      const customerId = await insert(tx, 'customers', {
        customer_no: `CUS${pad(i + 1, 5)}`,
        full_name: `${first} ${last} ${pad(i + 1, 2)}`,
        email: `${first.toLowerCase()}.${last.toLowerCase()}${i + 1}@example.test`,
        phone: `07700 900${pad(i, 3)}`,
        date_of_birth: `${between(rand, 1950, 1994)}-${pad(between(rand, 1, 12), 2)}-${pad(between(rand, 1, 28), 2)}`,
        created_at: createdAt,
      });
      customerIds.push(customerId);
    }

    const policyPlans = [];
    for (let i = 0; i < 150; i += 1) {
      policyPlans.push(planPolicy(i, rand, asOf));
    }

    const policyIds = [];
    const propertyRows = [];
    for (let i = 0; i < policyPlans.length; i += 1) {
      const plan = policyPlans[i];
      const customerId = customerIds[i % customerIds.length];
      const property = {
        construction_type: pick(rand, CONSTRUCTIONS),
        flood_zone: pick(rand, FLOOD_ZONES),
        year_built: between(rand, 1890, 2019),
      };
      const propertyId = await insert(tx, 'properties', {
        customer_id: customerId,
        address_line: `${between(rand, 1, 199)} ${STREETS[i % STREETS.length]} (unit ${i + 1})`,
        city: CITIES[i % CITIES.length],
        postcode: `NX${1 + (i % 9)} ${1 + (i % 8)}${String.fromCharCode(65 + (i % 20))}${String.fromCharCode(65 + ((i * 7) % 26))}`,
        construction_type: property.construction_type,
        year_built: property.year_built,
        flood_zone: property.flood_zone,
      });
      propertyRows.push({ propertyId, property });
      // Amounts are integer cents: 150,000.00-900,000.00 normally; 1.6M-2.4M for referrals.
      const sumInsured = plan.highValue
        ? between(rand, 160000000, 240000000)
        : between(rand, 15000000, 90000000);
      const deductible = pick(rand, DEDUCTIBLES);
      const rated = ratePolicy({ sumInsuredCents: sumInsured, deductibleCents: deductible, property, priorClaimCount: 0 });
      policyIds.push({
        id: null,
        customerId,
        propertyId,
        plan,
        sumInsured,
        deductible,
        premium: rated.premiumCents,
        property,
        flags: referralReasons({ sumInsuredCents: sumInsured, property, priorClaimCount: 0 }),
      });
    }

    for (let i = 0; i < policyIds.length; i += 1) {
      const p = policyIds[i];
      const plan = p.plan;
      const status = plan.status;
      p.id = await insert(tx, 'policies', {
        policy_no: `POL${pad(i + 1, 6)}`,
        customer_id: p.customerId,
        property_id: p.propertyId,
        previous_policy_id: null,
        status,
        term_start: plan.termStart,
        term_end: plan.termEnd,
        sum_insured_cents: p.sumInsured,
        deductible_cents: p.deductible,
        premium_cents: p.premium,
        version: 1,
        created_by: plan.creator,
        created_at: `${plan.termStart}T09:00:00.000Z`,
        updated_at: `${plan.termStart}T09:00:00.000Z`,
      });
      await insert(tx, 'policy_events', {
        policy_id: p.id,
        event_type: 'QUOTED',
        detail: `Seeded quote ${p.flags.length ? '(referred: ' + p.flags.join('; ') + ')' : ''}`.trim(),
        actor: plan.creator,
        created_at: `${plan.termStart}T09:00:00.000Z`,
      });
      if (status === 'BOUND' || status === 'CANCELLED' || status === 'EXPIRED') {
        await insert(tx, 'policy_events', {
          policy_id: p.id,
          event_type: 'BOUND',
          detail: 'Bound on synthetic issue date',
          actor: 'uw.lee',
          created_at: `${plan.termStart}T10:00:00.000Z`,
        });
      }
      if (status === 'CANCELLED') {
        await insert(tx, 'policy_events', {
          policy_id: p.id,
          event_type: 'CANCELLED',
          detail: 'Cancelled by insured (seeded)',
          actor: 'uw.patel',
          created_at: `${plan.cancelledOn}T12:00:00.000Z`,
        });
      }
    }

    // Invoices, payments and cancellation refunds for issued policies
    const invoiceIds = [];
    let invoiceSeq = 0;
    for (let i = 0; i < policyIds.length; i += 1) {
      const p = policyIds[i];
      const plan = p.plan;
      if (!plan.invoice) continue;
      invoiceSeq += 1;
      const dueDate = addDays(plan.termStart, 14);
      const paidCents = plan.paid === 'full' ? p.premium : plan.paid === 'part' ? Math.floor(p.premium / 2) : 0;
      const invoiceStatus = paidCents === p.premium ? 'PAID' : daysBetween(dueDate, asOf) > 0 ? 'OVERDUE' : 'OPEN';
      const invoiceId = await insert(tx, 'invoices', {
        invoice_no: `INV${pad(invoiceSeq, 6)}`,
        policy_id: p.id,
        amount_cents: p.premium,
        paid_cents: paidCents,
        due_date: dueDate,
        status: invoiceStatus,
        created_at: `${plan.termStart}T09:30:00.000Z`,
      });
      invoiceIds.push({ id: invoiceId, paidCents, policyIndex: i });
      if (paidCents > 0) {
        await insert(tx, 'payments', {
          invoice_id: invoiceId,
          amount_cents: paidCents,
          method: pick(rand, ['CARD', 'BANK', 'CHEQUE', 'CASH']),
          received_at: `${addDays(plan.termStart, 10)}T11:00:00.000Z`,
          recorded_by: 'bill.garcia',
        });
      }
      if (plan.status === 'CANCELLED') {
        const refund = unearnedPremium(p.premium, plan.termStart, plan.termEnd, plan.cancelledOn);
        if (refund > 0) {
          await insert(tx, 'refunds', {
            policy_id: p.id,
            amount_cents: refund,
            reason: 'Pro-rata refund on cancellation',
            issued_by: 'bill.chen',
            approved_by: 'sup.novak',
            issued_at: `${plan.cancelledOn}T14:00:00.000Z`,
          });
        }
      }
    }

    // Claims, claim payments and activity
    const eligible = policyIds.filter((p) => p.plan.claimable);
    let claimSeq = 0;
    for (let j = 0; j < 60; j += 1) {
      const p = eligible[(j * 7) % eligible.length];
      const plan = p.plan;
      // A loss must fall inside the term and not after the as-of date.
      const lastDay = plan.termEnd < asOf ? plan.termEnd : asOf;
      const maxOffset = Math.max(daysBetween(plan.termStart, lastDay), 0);
      const lossDate = addDays(plan.termStart, between(rand, 0, maxOffset));
      const status = CLAIM_CYCLE[j % CLAIM_CYCLE.length];
      claimSeq += 1;
      const reserve = ['RESERVED', 'SETTLED', 'CLOSED'].includes(status) ? between(rand, 50000, 2000000) : 0;
      let paid = 0;
      // SETTLED and CLOSED claims are fully paid, matching the settlement rule in services/claims.js.
      if (status === 'SETTLED' || status === 'CLOSED') paid = reserve;
      const adjuster = status === 'OPEN' || status === 'DENIED' ? null : userIds[pick(rand, ['adj.morgan', 'adj.khan', 'adj.ito'])];
      const claimId = await insert(tx, 'claims', {
        claim_no: `CLM${pad(claimSeq, 6)}`,
        policy_id: p.id,
        loss_date: lossDate,
        reported_date: addDays(lossDate, between(rand, 0, 5)),
        cause: pick(rand, CAUSES),
        description: 'Synthetic loss description for training data',
        status,
        reserve_cents: reserve,
        paid_cents: paid,
        fraud_flag: status === 'FRAUD_REVIEW' ? 1 : 0,
        assigned_to: adjuster,
        version: 1,
        created_by: 'adj.morgan',
        created_at: `${lossDate}T12:00:00.000Z`,
        updated_at: `${asOf}T08:00:00.000Z`,
      });
      if (paid > 0) {
        const split = status === 'CLOSED' && reserve > 200000 ? Math.floor(paid / 2) : paid;
        await insert(tx, 'claim_payments', {
          claim_id: claimId,
          amount_cents: split,
          payee: 'Insured',
          requested_by: 'adj.morgan',
          approved_by: split > 500000 ? 'sup.novak' : 'adj.morgan',
          paid_at: `${addDays(lossDate, 30)}T10:00:00.000Z`,
        });
        if (split < paid) {
          await insert(tx, 'claim_payments', {
            claim_id: claimId,
            amount_cents: paid - split,
            payee: 'Repairer',
            requested_by: 'adj.khan',
            approved_by: 'adj.khan',
            paid_at: `${addDays(lossDate, 45)}T10:00:00.000Z`,
          });
        }
      }
      await insert(tx, 'claim_activity', {
        claim_id: claimId,
        activity_type: 'FNOL',
        note: 'First notice of loss recorded',
        actor: 'adj.morgan',
        created_at: `${lossDate}T12:00:00.000Z`,
      });
      if (status !== 'OPEN') {
        await insert(tx, 'claim_activity', {
          claim_id: claimId,
          activity_type: 'STATUS',
          note: `Status set to ${status} (seeded)`,
          actor: 'adj.khan',
          created_at: `${addDays(lossDate, 3)}T09:00:00.000Z`,
        });
      }
    }

    await seedWorkAreas(tx, { userIds, policyIds, customerIds, createdAt, asOf });

    await insert(tx, 'audit_log', {
      occurred_at: createdAt,
      actor: 'system',
      action: 'SEED_LOAD',
      entity_type: 'DATABASE',
      entity_id: 'demo',
      outcome: 'SUCCESS',
      detail: `Synthetic demo data loaded (as-of ${asOf})`,
    });
  });

  return { passwords };
}

/**
 * Demo rows for the underwriting, reinsurance, documents, correspondence and workflow areas.
 * Counts are fixed: 3 moratoriums (1 lifted), 2 treaties, 6 documents, 4 letters (2 sent),
 * 8 tasks (3 done), 6 diary entries and 10 notifications. Rating factors come from init.
 */
async function seedWorkAreas(tx, { userIds, policyIds, customerIds, createdAt, asOf }) {
  await insert(tx, 'moratoriums', {
    postcode_prefix: 'NX3', flood_zone: null, from_date: '2026-11-01', to_date: '2027-01-31',
    reason: 'Drainage works in NX3 (synthetic)', is_active: 1, created_by: 'uw.patel', created_at: createdAt,
  });
  await insert(tx, 'moratoriums', {
    postcode_prefix: null, flood_zone: 'HIGH', from_date: '2026-10-01', to_date: '2026-10-31',
    reason: 'Flood model review (lifted)', is_active: 0, created_by: 'uw.lee', created_at: createdAt,
  });
  await insert(tx, 'moratoriums', {
    postcode_prefix: 'NX9', flood_zone: 'MEDIUM', from_date: '2026-12-01', to_date: '2026-12-31',
    reason: 'Reinsurer capacity review (synthetic)', is_active: 1, created_by: 'uw.lee', created_at: createdAt,
  });

  await insert(tx, 'treaties', {
    treaty_code: 'QS-2026', name: 'Property quota share 2026', reinsurer: 'Northwind Re (synthetic)',
    cession_bp: 3000, limit_cents: 500000000, term_start: '2026-01-01', term_end: '2026-12-31',
    is_active: 1, created_by: 'sup.novak', created_at: createdAt,
  });
  await insert(tx, 'treaties', {
    treaty_code: 'XL-2027', name: 'Catastrophe excess of loss 2027', reinsurer: 'Harbor Mutual (synthetic)',
    cession_bp: 1500, limit_cents: 1000000000, term_start: '2027-01-01', term_end: '2027-12-31',
    is_active: 1, created_by: 'sup.novak', created_at: createdAt,
  });

  // Documents are small synthetic files. The bytes are generated here and stored as base64 with
  // a SHA-256 digest, matching the upload path in services/documents.js.
  const docs = [
    { title: 'Survey report (synthetic)', fileName: 'survey-report.txt', contentType: 'text/plain', text: 'Synthetic survey: roof sound, gutters need cleaning.\n', customerIndex: 0, policyIndex: 0 },
    { title: 'Photo of front elevation', fileName: 'front-elevation.png', contentType: 'image/png', bytes: PNG_1x1, customerIndex: 1, policyIndex: 1 },
    { title: 'Customer ID copy (synthetic)', fileName: 'id-copy.pdf', contentType: 'application/pdf', text: '%PDF-1.4\n% synthetic placeholder\n', customerIndex: 2, policyIndex: null },
    { title: 'Loss photo (synthetic)', fileName: 'loss-photo.jpg', contentType: 'image/jpeg', bytes: JPEG_HEADER, customerIndex: 3, policyIndex: 3 },
    { title: 'Inspection notes', fileName: 'inspection.txt', contentType: 'text/plain', text: 'Synthetic inspection notes for training.\n', customerIndex: 4, policyIndex: 4 },
    { title: 'Terms reminder (synthetic)', fileName: 'terms.txt', contentType: 'text/plain', text: 'Synthetic terms summary.\n', customerIndex: 5, policyIndex: null },
  ];
  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i];
    const bytes = d.bytes || Buffer.from(d.text, 'utf8');
    await insert(tx, 'documents', {
      document_no: `DOC${pad(i + 1, 6)}`,
      customer_id: customerIds[d.customerIndex],
      policy_id: d.policyIndex === null ? null : policyIds[d.policyIndex].id,
      claim_id: null,
      title: d.title,
      file_name: d.fileName,
      content_type: d.contentType,
      size_bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      content_b64: bytes.toString('base64'),
      uploaded_by: i % 2 === 0 ? 'adj.morgan' : 'uw.lee',
      uploaded_at: `${asOf}T08:30:00.000Z`,
    });
  }

  const letters = [
    { code: 'RENEWAL_NOTICE', policyIndex: 2, status: 'SENT' },
    { code: 'PAYMENT_REMINDER', policyIndex: 4, status: 'SENT' },
    { code: 'COVER_CONFIRMATION', policyIndex: 0, status: 'DRAFT' },
    { code: 'CANCELLATION_NOTICE', policyIndex: 6, status: 'DRAFT' },
  ];
  for (let i = 0; i < letters.length; i += 1) {
    const l = letters[i];
    const p = policyIds[l.policyIndex];
    const body = `Seeded synthetic letter for policy ${p.plan.termStart} (${l.code}).`;
    await insert(tx, 'correspondence', {
      template_code: l.code,
      policy_id: p.id,
      status: l.status,
      body,
      created_by: 'bill.garcia',
      created_at: `${asOf}T09:00:00.000Z`,
      sent_at: l.status === 'SENT' ? `${asOf}T09:05:00.000Z` : null,
    });
  }

  const taskRows = [
    { title: 'Chase missing survey', assignee: 'adj.morgan', due: '2026-12-15', status: 'OPEN', entityType: 'CLAIM', entityRef: 'CLM000001' },
    { title: 'Review referred quote', assignee: 'uw.lee', due: '2026-12-20', status: 'OPEN', entityType: 'POLICY', entityRef: 'POL000001' },
    { title: 'Call customer about renewal', assignee: 'bill.garcia', due: '2026-12-30', status: 'OPEN', entityType: 'CUSTOMER', entityRef: 'CUS00001' },
    { title: 'Approve Q4 commission run', assignee: 'sup.novak', due: '2026-12-31', status: 'OPEN', entityType: null, entityRef: null },
    { title: 'Confirm treaty cession split', assignee: 'sup.novak', due: '2026-12-10', status: 'DONE', entityType: null, entityRef: null },
    { title: 'File fraud review notes', assignee: 'adj.khan', due: '2026-12-12', status: 'DONE', entityType: 'CLAIM', entityRef: 'CLM000002' },
    { title: 'Verify ID for new customer', assignee: 'adj.ito', due: '2027-01-08', status: 'OPEN', entityType: 'CUSTOMER', entityRef: 'CUS00003' },
    { title: 'Update flood zone survey', assignee: 'uw.patel', due: '2026-12-18', status: 'DONE', entityType: 'POLICY', entityRef: 'POL000002' },
  ];
  for (let i = 0; i < taskRows.length; i += 1) {
    const t = taskRows[i];
    await insert(tx, 'tasks', {
      title: t.title,
      detail: 'Synthetic task for training',
      assignee_id: userIds[t.assignee],
      due_date: t.due,
      status: t.status,
      entity_type: t.entityType,
      entity_ref: t.entityRef,
      created_by: 'sup.novak',
      created_at: `${asOf}T07:30:00.000Z`,
      completed_at: t.status === 'DONE' ? `${asOf}T07:45:00.000Z` : null,
    });
  }

  const diaryRows = [
    { type: 'CUSTOMER', ref: 'CUS00001', note: 'Customer asked about renewal options (synthetic).', author: 'bill.garcia', follow: '2027-01-05' },
    { type: 'CUSTOMER', ref: 'CUS00002', note: 'Address confirmed by phone (synthetic).', author: 'adj.morgan', follow: null },
    { type: 'POLICY', ref: 'POL000001', note: 'Underwriter asked for updated survey.', author: 'uw.lee', follow: '2027-01-10' },
    { type: 'CLAIM', ref: 'CLM000001', note: 'Awaiting repairer estimate (synthetic).', author: 'adj.morgan', follow: '2027-01-03' },
    { type: 'CLAIM', ref: 'CLM000002', note: 'Fraud review opened; documents requested.', author: 'adj.khan', follow: null },
    { type: 'POLICY', ref: 'POL000003', note: 'Premium payment plan agreed.', author: 'bill.chen', follow: null },
  ];
  for (let i = 0; i < diaryRows.length; i += 1) {
    const d = diaryRows[i];
    await insert(tx, 'diary_entries', {
      entity_type: d.type,
      entity_ref: d.ref,
      note: d.note,
      follow_up_date: d.follow,
      author: d.author,
      created_at: `${asOf}T08:10:00.000Z`,
    });
  }

  const notes = [
    ['adj.morgan', 'New task: Chase missing survey (due 2026-12-15)', 'TASK', 1],
    ['uw.lee', 'New task: Review referred quote (due 2026-12-20)', 'TASK', 0],
    ['bill.garcia', 'New task: Call customer about renewal (due 2026-12-30)', 'TASK', 0],
    ['sup.novak', 'New task: Approve Q4 commission run (due 2026-12-31)', 'TASK', 1],
    ['adj.khan', 'Fraud review opened on CLM000002', 'CLAIM', 0],
    ['adj.ito', 'New task: Verify ID for new customer (due 2027-01-08)', 'TASK', 0],
    ['uw.patel', 'Moratorium lifted for HIGH flood zone', 'UNDERWRITING', 1],
    ['bill.chen', 'Refund approved for cancelled policy', 'BILLING', 1],
    ['viewer.okafor', 'Monthly summary report is ready', 'REPORT', 0],
    ['admin', 'Demo data loaded (synthetic)', 'SYSTEM', 1],
  ];
  for (let i = 0; i < notes.length; i += 1) {
    const [username, message, source, read] = notes[i];
    await insert(tx, 'notifications', {
      user_id: userIds[username],
      message,
      source,
      created_at: `${asOf}T08:20:00.000Z`,
      read_at: read ? `${asOf}T08:25:00.000Z` : null,
    });
  }
}

/** A valid 1x1 PNG (synthetic image). */
const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** JPEG start-of-image marker followed by filler, enough for the magic-number check. */
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);

/**
 * Plans one synthetic policy. Mix: 80 active, 20 ended-but-still-bound (for the expiration job),
 * 10 cancelled, 8 quoted, 7 referred, 5 declined and 20 renewal candidates within 60 days.
 */
function planPolicy(i, rand, asOf) {
  const base = { creator: pick(rand, ['uw.lee', 'uw.patel']), invoice: false, paid: 'none', claimable: false, highValue: false, cancelledOn: null };
  if (i < 15) {
    // Renewal candidates: term ends 55-64 days after the anchor date.
    const end = addDays(asOf, between(rand, 55, 64));
    return Object.assign(base, { status: 'BOUND', termStart: addDays(end, -365), termEnd: end, invoice: true, paid: 'full', claimable: true });
  }
  if (i < 80) {
    const start = addDays(asOf, -between(rand, 10, 300));
    return Object.assign(base, { status: 'BOUND', termStart: start, termEnd: addDays(start, 365), invoice: true, paid: pick(rand, ['full', 'full', 'part', 'none']), claimable: true });
  }
  if (i < 100) {
    const end = addDays(asOf, -between(rand, 1, 90));
    return Object.assign(base, { status: 'BOUND', termStart: addDays(end, -365), termEnd: end, invoice: true, paid: 'full', claimable: true });
  }
  if (i < 110) {
    const start = addDays(asOf, -between(rand, 120, 250));
    const cancelledOn = addDays(start, between(rand, 60, 200));
    return Object.assign(base, { status: 'CANCELLED', termStart: start, termEnd: addDays(start, 365), invoice: true, paid: 'full', cancelledOn });
  }
  if (i < 118) {
    const start = addDays(asOf, between(rand, 20, 60));
    return Object.assign(base, { status: 'QUOTED', termStart: start, termEnd: addDays(start, 365) });
  }
  if (i < 125) {
    const start = addDays(asOf, between(rand, 20, 60));
    return Object.assign(base, { status: 'REFERRED', termStart: start, termEnd: addDays(start, 365), highValue: true });
  }
  if (i < 130) {
    const start = addDays(asOf, between(rand, 20, 60));
    return Object.assign(base, { status: 'DECLINED', termStart: start, termEnd: addDays(start, 365) });
  }
  const start = addDays(asOf, -between(rand, 30, 200));
  return Object.assign(base, { status: 'BOUND', termStart: start, termEnd: addDays(start, 365), invoice: true, paid: 'full', claimable: true });
}

/** 14 URL-safe characters plus a digit and an upper-case letter to satisfy the password policy. */
function randomPassword() {
  return `${crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, 'k').slice(0, 14)}A9`;
}

module.exports = { seedDemoData, SEED_AS_OF, USERS };
