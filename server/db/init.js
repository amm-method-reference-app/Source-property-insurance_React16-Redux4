'use strict';

const fs = require('fs');
const path = require('path');
const { Database } = require('./database');
const { ROLES, ROLE_PERMISSION_PAIRS } = require('../security/permissions');
const { defaultTable } = require('../domain/rating');
const { TEMPLATES } = require('../services/correspondence');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const DEMO_TITLE = 'PropertyInsurance-DEMO-LOCAL';
const RESET_PHRASE = 'DELETE DEMO DATA';

/** Letter templates and the starting rating factors. Existing rows are kept, so edits survive a re-run. */
async function applyReferenceData(db) {
  for (let i = 0; i < TEMPLATES.length; i += 1) {
    const [code, title, body] = TEMPLATES[i];
    await db.run('INSERT OR IGNORE INTO correspondence_templates (template_code, title, body) VALUES (?, ?, ?)', [code, title, body]);
  }
  const table = defaultTable();
  const types = Object.keys(table);
  for (let i = 0; i < types.length; i += 1) {
    const keys = Object.keys(table[types[i]]);
    for (let j = 0; j < keys.length; j += 1) {
      await db.run(
        "INSERT OR IGNORE INTO rating_factors (factor_type, factor_key, basis_points, updated_by, updated_at) VALUES (?, ?, ?, 'system', '2026-01-01T00:00:00.000Z')",
        [types[i], keys[j], table[types[i]][keys[j]]],
      );
    }
  }
}

/** Creates tables, indexes and reference rows. Safe to run repeatedly. */
async function applySchema(db) {
  await db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  await db.run(
    "INSERT OR IGNORE INTO app_config (config_key, config_value) VALUES ('database_title', ?)",
    [DEMO_TITLE],
  );
  await db.run(
    "INSERT OR IGNORE INTO app_config (config_key, config_value) VALUES ('schema_version', '1')",
  );
  await applyReferenceData(db);
  const roleCodes = Object.keys(ROLES);
  for (let i = 0; i < roleCodes.length; i += 1) {
    const code = roleCodes[i];
    await db.run('INSERT OR IGNORE INTO roles (role_code, role_name) VALUES (?, ?)', [code, ROLES[code].name]);
  }
  for (let i = 0; i < ROLE_PERMISSION_PAIRS.length; i += 1) {
    const [role, permission] = ROLE_PERMISSION_PAIRS[i];
    await db.run(
      'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)',
      [role, permission],
    );
  }
}

/** Refuses to act on any database that does not carry the demo marker. */
async function assertDemoDatabase(db) {
  const row = await db.get("SELECT config_value FROM app_config WHERE config_key = 'database_title'");
  if (!row || row.config_value !== DEMO_TITLE) {
    throw new Error('Refusing to continue: the target is not the labelled demo database');
  }
}

/**
 * Opens the demo database. A new file gets the schema and the demo marker. An existing file
 * is only opened if it already carries the marker; an unrelated database is never altered.
 */
async function openDemoDatabase(filePath) {
  const isNew = !fs.existsSync(filePath) || fs.statSync(filePath).size === 0;
  const db = new Database(filePath);
  await db.open();
  try {
    if (isNew) {
      await applySchema(db);
    } else {
      const table = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_config'");
      if (!table) throw new Error('Refusing to open: the file is not a demo database (no app_config table)');
      await assertDemoDatabase(db);
    }
  } catch (err) {
    await db.close();
    throw err;
  }
  return db;
}

/**
 * Deletes the demo database file. Requires the exact typed phrase and the demo marker,
 * and never touches a file that is absent or unmarked.
 */
async function resetDemoDatabase(dbPath, confirmPhrase) {
  if (confirmPhrase !== RESET_PHRASE) {
    throw new Error(`Reset cancelled: type exactly "${RESET_PHRASE}" to confirm`);
  }
  if (!path.basename(dbPath).toLowerCase().includes('demo')) {
    throw new Error('Refusing to reset: the database file name must contain "demo"');
  }
  if (!fs.existsSync(dbPath)) {
    throw new Error('Refusing to reset: the database file does not exist');
  }
  const db = new Database(dbPath);
  await db.open();
  try {
    await assertDemoDatabase(db);
  } finally {
    await db.close();
  }
  fs.unlinkSync(dbPath);
  ['-journal', '-wal', '-shm'].forEach((suffix) => {
    if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
  });
  return { deleted: dbPath };
}

module.exports = {
  applySchema,
  assertDemoDatabase,
  openDemoDatabase,
  resetDemoDatabase,
  DEMO_TITLE,
  RESET_PHRASE,
};
