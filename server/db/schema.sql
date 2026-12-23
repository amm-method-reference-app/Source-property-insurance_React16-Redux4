-- Property insurance demo schema (SQLite 3.31.x as bundled with sqlite3@5.0.0).
-- Monetary values are INTEGER minor units (cents); dates are ISO-8601 text (YYYY-MM-DD)
-- and timestamps are ISO-8601 UTC text. Applied by server/db/init.js; idempotent.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_config (
  config_key   TEXT PRIMARY KEY,
  config_value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  role_code TEXT PRIMARY KEY,
  role_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_code       TEXT NOT NULL REFERENCES roles(role_code),
  permission_code TEXT NOT NULL,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE IF NOT EXISTS users (
  user_id              INTEGER PRIMARY KEY AUTOINCREMENT,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name            TEXT NOT NULL,
  role_code            TEXT NOT NULL REFERENCES roles(role_code),
  password_hash        TEXT NOT NULL,
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  failed_attempts      INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until         TEXT,
  created_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS customers (
  customer_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_no   TEXT NOT NULL UNIQUE,
  full_name     TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  email         TEXT,
  phone         TEXT,
  date_of_birth TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_customers_name ON customers(full_name);
CREATE INDEX IF NOT EXISTS ix_customers_email ON customers(email);

CREATE TABLE IF NOT EXISTS properties (
  property_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id       INTEGER NOT NULL REFERENCES customers(customer_id),
  address_line      TEXT NOT NULL,
  city              TEXT NOT NULL,
  postcode          TEXT NOT NULL,
  construction_type TEXT NOT NULL CHECK (construction_type IN ('BRICK', 'TIMBER', 'STEEL', 'MIXED')),
  year_built        INTEGER NOT NULL CHECK (year_built BETWEEN 1800 AND 2100),
  flood_zone        TEXT NOT NULL CHECK (flood_zone IN ('LOW', 'MEDIUM', 'HIGH')),
  UNIQUE (customer_id, address_line, postcode)
);
CREATE INDEX IF NOT EXISTS ix_properties_customer ON properties(customer_id);

CREATE TABLE IF NOT EXISTS policies (
  policy_id          INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_no          TEXT NOT NULL UNIQUE,
  customer_id        INTEGER NOT NULL REFERENCES customers(customer_id),
  property_id        INTEGER NOT NULL REFERENCES properties(property_id),
  previous_policy_id INTEGER REFERENCES policies(policy_id),
  status             TEXT NOT NULL CHECK (status IN ('QUOTED', 'REFERRED', 'DECLINED', 'BOUND', 'CANCELLED', 'EXPIRED')),
  term_start         TEXT NOT NULL,
  term_end           TEXT NOT NULL,
  sum_insured_cents  INTEGER NOT NULL CHECK (sum_insured_cents > 0),
  deductible_cents   INTEGER NOT NULL CHECK (deductible_cents IN (25000, 50000, 100000)),
  premium_cents      INTEGER NOT NULL CHECK (premium_cents > 0),
  version            INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by         TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  CHECK (term_end > term_start)
);
CREATE INDEX IF NOT EXISTS ix_policies_customer ON policies(customer_id);
CREATE INDEX IF NOT EXISTS ix_policies_status_end ON policies(status, term_end);
CREATE INDEX IF NOT EXISTS ix_policies_property ON policies(property_id);

CREATE TABLE IF NOT EXISTS policy_events (
  event_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_id  INTEGER NOT NULL REFERENCES policies(policy_id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'QUOTED', 'REFERRAL_APPROVED', 'REFERRAL_DECLINED', 'BOUND', 'ENDORSED',
    'CANCELLED', 'REINSTATED', 'RENEWAL_QUOTED', 'EXPIRED')),
  detail     TEXT NOT NULL DEFAULT '',
  actor      TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_policy_events_policy ON policy_events(policy_id);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no   TEXT NOT NULL UNIQUE,
  policy_id    INTEGER NOT NULL REFERENCES policies(policy_id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_cents   INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  due_date     TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('OPEN', 'OVERDUE', 'PAID', 'VOID')),
  created_at   TEXT NOT NULL,
  CHECK (paid_cents <= amount_cents)
);
CREATE INDEX IF NOT EXISTS ix_invoices_policy ON invoices(policy_id);
CREATE INDEX IF NOT EXISTS ix_invoices_status_due ON invoices(status, due_date);

CREATE TABLE IF NOT EXISTS payments (
  payment_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id   INTEGER NOT NULL REFERENCES invoices(invoice_id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method       TEXT NOT NULL CHECK (method IN ('CARD', 'BANK', 'CHEQUE', 'CASH')),
  received_at  TEXT NOT NULL,
  recorded_by  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_payments_invoice ON payments(invoice_id);

CREATE TABLE IF NOT EXISTS refunds (
  refund_id    INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_id    INTEGER NOT NULL REFERENCES policies(policy_id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason       TEXT NOT NULL,
  issued_by    TEXT NOT NULL,
  approved_by  TEXT NOT NULL,
  issued_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_refunds_policy ON refunds(policy_id);

CREATE TABLE IF NOT EXISTS claims (
  claim_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_no      TEXT NOT NULL UNIQUE,
  policy_id     INTEGER NOT NULL REFERENCES policies(policy_id),
  loss_date     TEXT NOT NULL,
  reported_date TEXT NOT NULL,
  cause         TEXT NOT NULL CHECK (cause IN ('FIRE', 'WATER', 'THEFT', 'STORM', 'SUBSIDENCE', 'FLOOD', 'OTHER')),
  description   TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('OPEN', 'ASSIGNED', 'RESERVED', 'FRAUD_REVIEW', 'SETTLED', 'CLOSED', 'DENIED')),
  reserve_cents INTEGER NOT NULL DEFAULT 0 CHECK (reserve_cents >= 0),
  paid_cents    INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  fraud_flag    INTEGER NOT NULL DEFAULT 0 CHECK (fraud_flag IN (0, 1)),
  assigned_to   INTEGER REFERENCES users(user_id),
  version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (paid_cents <= reserve_cents)
);
CREATE INDEX IF NOT EXISTS ix_claims_policy ON claims(policy_id);
CREATE INDEX IF NOT EXISTS ix_claims_status ON claims(status);

CREATE TABLE IF NOT EXISTS claim_payments (
  claim_payment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id         INTEGER NOT NULL REFERENCES claims(claim_id),
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  payee            TEXT NOT NULL,
  requested_by     TEXT NOT NULL,
  approved_by      TEXT NOT NULL,
  paid_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_claim_payments_claim ON claim_payments(claim_id);

CREATE TABLE IF NOT EXISTS claim_recoveries (
  recovery_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id      INTEGER NOT NULL REFERENCES claims(claim_id),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  source        TEXT NOT NULL CHECK (source IN ('SUBROGATION', 'SALVAGE', 'THIRD_PARTY')),
  recorded_by   TEXT NOT NULL,
  recovered_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_claim_recoveries_claim ON claim_recoveries(claim_id);

CREATE TABLE IF NOT EXISTS claim_activity (
  activity_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id      INTEGER NOT NULL REFERENCES claims(claim_id),
  activity_type TEXT NOT NULL,
  note          TEXT NOT NULL,
  actor         TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_claim_activity_claim ON claim_activity(claim_id);

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id    INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  outcome     TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'DENIED')),
  detail      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_audit_actor ON audit_log(actor);
CREATE INDEX IF NOT EXISTS ix_audit_occurred ON audit_log(occurred_at);

CREATE TABLE IF NOT EXISTS job_runs (
  run_id            INTEGER PRIMARY KEY AUTOINCREMENT,
  job_name          TEXT NOT NULL,
  requested_by      TEXT NOT NULL,
  started_at        TEXT NOT NULL,
  finished_at       TEXT,
  status            TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED')),
  records_processed INTEGER NOT NULL DEFAULT 0,
  message           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_job_runs_name ON job_runs(job_name, started_at);

-- ---------------------------------------------------------------------------
-- Underwriting: moratoriums (temporary stop on new quotes) and editable rating factors
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS moratoriums (
  moratorium_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  postcode_prefix TEXT,
  flood_zone      TEXT CHECK (flood_zone IS NULL OR flood_zone IN ('LOW', 'MEDIUM', 'HIGH')),
  from_date       TEXT NOT NULL,
  to_date         TEXT NOT NULL,
  reason          TEXT NOT NULL,
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  CHECK (to_date >= from_date),
  CHECK (postcode_prefix IS NOT NULL OR flood_zone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_moratoriums_active ON moratoriums(is_active, from_date, to_date);

CREATE TABLE IF NOT EXISTS rating_factors (
  factor_type  TEXT NOT NULL CHECK (factor_type IN ('CONSTRUCTION', 'FLOOD', 'DEDUCTIBLE')),
  factor_key   TEXT NOT NULL,
  basis_points INTEGER NOT NULL CHECK (basis_points BETWEEN 1 AND 100000),
  updated_by   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (factor_type, factor_key)
);

-- ---------------------------------------------------------------------------
-- Reinsurance: treaties and cessions of written premium and sums insured
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS treaties (
  treaty_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  treaty_code   TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  reinsurer     TEXT NOT NULL,
  cession_bp    INTEGER NOT NULL CHECK (cession_bp BETWEEN 1 AND 10000),
  limit_cents   INTEGER NOT NULL CHECK (limit_cents > 0),
  term_start    TEXT NOT NULL,
  term_end      TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  CHECK (term_end > term_start)
);

-- ---------------------------------------------------------------------------
-- Documents: synthetic files stored in the database as base64 text, with a SHA-256 digest
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  document_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  document_no  TEXT NOT NULL UNIQUE,
  customer_id  INTEGER REFERENCES customers(customer_id),
  policy_id    INTEGER REFERENCES policies(policy_id),
  claim_id     INTEGER REFERENCES claims(claim_id),
  title        TEXT NOT NULL,
  file_name    TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg', 'text/plain')),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256       TEXT NOT NULL,
  content_b64  TEXT NOT NULL,
  uploaded_by  TEXT NOT NULL,
  uploaded_at  TEXT NOT NULL,
  CHECK (customer_id IS NOT NULL OR policy_id IS NOT NULL OR claim_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_documents_customer ON documents(customer_id);
CREATE INDEX IF NOT EXISTS ix_documents_policy ON documents(policy_id);
CREATE INDEX IF NOT EXISTS ix_documents_claim ON documents(claim_id);

-- ---------------------------------------------------------------------------
-- Correspondence: letters generated from templates; sending is a local simulation (no e-mail)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS correspondence_templates (
  template_code TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS correspondence (
  correspondence_id INTEGER PRIMARY KEY AUTOINCREMENT,
  template_code     TEXT NOT NULL REFERENCES correspondence_templates(template_code),
  policy_id         INTEGER NOT NULL REFERENCES policies(policy_id),
  status            TEXT NOT NULL CHECK (status IN ('DRAFT', 'SENT')),
  body              TEXT NOT NULL,
  created_by        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  sent_at           TEXT
);
CREATE INDEX IF NOT EXISTS ix_correspondence_policy ON correspondence(policy_id);

-- ---------------------------------------------------------------------------
-- Workflow: tasks, diary entries and notifications
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  task_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  detail       TEXT NOT NULL DEFAULT '',
  assignee_id  INTEGER NOT NULL REFERENCES users(user_id),
  due_date     TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('OPEN', 'DONE')),
  entity_type  TEXT,
  entity_ref   TEXT,
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_tasks_assignee_status ON tasks(assignee_id, status);

CREATE TABLE IF NOT EXISTS diary_entries (
  diary_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('CUSTOMER', 'POLICY', 'CLAIM')),
  entity_ref     TEXT NOT NULL,
  note           TEXT NOT NULL,
  follow_up_date TEXT,
  author         TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_diary_entity ON diary_entries(entity_type, entity_ref);

CREATE TABLE IF NOT EXISTS notifications (
  notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(user_id),
  message         TEXT NOT NULL,
  source          TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  read_at         TEXT
);
CREATE INDEX IF NOT EXISTS ix_notifications_user ON notifications(user_id, read_at);
