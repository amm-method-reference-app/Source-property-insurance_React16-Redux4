'use strict';

/**
 * Helpers shared by the full browser end-to-end run (tests/e2e/full-e2e.js). They drive the built
 * client through a real Chromium-based browser using only what a user sees: labels, buttons, rows.
 * Credentials come from demo-credentials.txt and are never printed.
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const sqlite3 = require('sqlite3');

const ROOT = path.resolve(__dirname, '..', '..');
const SCREEN = path.join(ROOT, 'screen');
const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const BROWSER = process.argv[3] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const results = [];
let shotNumber = 0;
let lastShot = '';
const pending = new WeakMap();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const todayIso = () => new Date().toISOString().slice(0, 10);
function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function loadCredentials() {
  const creds = {};
  fs.readFileSync(path.join(ROOT, 'demo-credentials.txt'), 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^([a-z][a-z0-9._-]*):\s+(\S+)$/.exec(line.trim());
    if (match) creds[match[1]] = match[2];
  });
  return creds;
}

function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail || '', screenshot: lastShot });
  lastShot = '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  return Boolean(ok);
}

/** Counts in-flight API requests per page so actions can wait for the screen to settle. */
function track(page) {
  pending.set(page, 0);
  const bump = (delta) => (request) => {
    if (request.url().includes('/api/')) pending.set(page, Math.max(0, pending.get(page) + delta));
  };
  page.on('request', bump(1));
  page.on('requestfinished', bump(-1));
  page.on('requestfailed', bump(-1));
}

async function settle(page) {
  let quiet = 0;
  for (let i = 0; i < 80 && quiet < 3; i += 1) {
    await sleep(100);
    quiet = pending.get(page) === 0 ? quiet + 1 : 0;
  }
}

const bodyText = (page) => page.evaluate(() => document.body.innerText);

async function waitText(page, needle, timeout = 8000) {
  try {
    await page.waitForFunction((n) => document.body.innerText.includes(n), { timeout }, needle);
    return true;
  } catch (err) {
    return false;
  }
}

/** Finds the element that scopes a field or button: the parent of the heading containing `scope`. */
const SCOPE_JS = `
  function scopeRoot(scope) {
    if (!scope) return document;
    const heads = Array.from(document.querySelectorAll('h1,h2,h3,h4'));
    const head = heads.find((e) => e.innerText.trim() === scope) || heads.find((e) => e.innerText.includes(scope));
    return head ? head.parentElement : null;
  }
`;

async function click(page, label, scope) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const done = await page.evaluate(`(function (text, scope) {
      ${SCOPE_JS}
      const root = scopeRoot(scope);
      if (!root) return false;
      const button = Array.from(root.querySelectorAll('button')).find((b) => b.innerText.trim() === text && !b.disabled);
      if (button) { button.scrollIntoView({ block: 'center' }); button.click(); }
      return Boolean(button);
    })(${JSON.stringify(label)}, ${JSON.stringify(scope || null)})`);
    if (done) {
      await sleep(150);
      await settle(page);
      return;
    }
    await sleep(200);
  }
  throw new Error(`Button not found or disabled: ${label}${scope ? ` (in ${scope})` : ''}`);
}

async function typeInto(page, label, value, scope) {
  await settle(page);
  const state = await page.evaluate(`(function (label, scope) {
    ${SCOPE_JS}
    const root = scopeRoot(scope);
    if (!root) return 'scope';
    const wrapper = Array.from(root.querySelectorAll('label.field')).find((l) => l.querySelector('.field-label').innerText.trim() === label);
    const input = wrapper && wrapper.querySelector('input, select');
    if (!input) return 'field';
    input.scrollIntoView({ block: 'center' });
    input.focus();
    return 'ok';
  })(${JSON.stringify(label)}, ${JSON.stringify(scope || null)})`);
  if (state !== 'ok') throw new Error(`Field not found: ${label}${scope ? ` (in ${scope})` : ''}`);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  if (value === '') await page.keyboard.press('Backspace');
  else await page.keyboard.type(String(value));
}

/** Chooses a list option by its value or by a fragment of its visible text. */
async function selectOption(page, label, wanted, scope) {
  await settle(page);
  const state = await page.evaluate(`(function (label, wanted, scope) {
    ${SCOPE_JS}
    const root = scopeRoot(scope);
    if (!root) return 'scope';
    const wrapper = Array.from(root.querySelectorAll('label.field')).find((l) => l.querySelector('.field-label').innerText.trim() === label);
    const select = wrapper && wrapper.querySelector('select');
    if (!select) return 'field';
    const option = Array.from(select.options).find((o) => o.value === wanted) || Array.from(select.options).find((o) => o.text.includes(wanted));
    if (!option) return 'option';
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })(${JSON.stringify(label)}, ${JSON.stringify(wanted)}, ${JSON.stringify(scope || null)})`);
  if (state !== 'ok') throw new Error(`Cannot choose "${wanted}" in ${label}: ${state}`);
}

const matchesAll = (text, needles) => [].concat(needles).every((n) => text.includes(n));

async function clickRow(page, rowText) {
  await settle(page);
  const needles = JSON.stringify([].concat(rowText));
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const found = await page.evaluate(`(function (needles) {
      const row = Array.from(document.querySelectorAll('table.data tbody tr')).find((tr) => needles.every((n) => tr.innerText.includes(n)));
      if (row) { row.scrollIntoView({ block: 'center' }); row.click(); }
      return Boolean(row);
    })(${needles})`);
    if (found) {
      await sleep(150);
      await settle(page);
      return;
    }
    await sleep(200);
  }
  throw new Error(`Row not found: ${[].concat(rowText).join(' + ')}`);
}

async function clickRowButton(page, rowText, label) {
  await settle(page);
  const found = await page.evaluate(`(function (needles, label) {
    const row = Array.from(document.querySelectorAll('table.data tbody tr')).find((tr) => needles.every((n) => tr.innerText.includes(n)));
    const button = row && Array.from(row.querySelectorAll('button')).find((b) => b.innerText.trim() === label && !b.disabled);
    if (button) { button.scrollIntoView({ block: 'center' }); button.click(); }
    return Boolean(button);
  })(${JSON.stringify([].concat(rowText))}, ${JSON.stringify(label)})`);
  if (!found) throw new Error(`Button "${label}" not found in row ${[].concat(rowText).join(' + ')}`);
  await sleep(150);
  await settle(page);
}

/** Cell text of every row in the first table after the heading that starts with `heading`. */
async function tableRows(page, heading) {
  return page.evaluate(`(function (heading) {
    const head = Array.from(document.querySelectorAll('h2,h3')).find((e) => e.innerText.trim().startsWith(heading));
    let node = head && head.nextElementSibling;
    while (node && !(node.matches('table') || node.querySelector('table'))) node = node.nextElementSibling;
    const table = node && (node.matches('table') ? node : node.querySelector('table'));
    if (!table) return [];
    return Array.from(table.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.innerText.trim()));
  })(${JSON.stringify(heading)})`);
}

async function navItems(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('nav.nav button')).map((b) => b.innerText.trim()));
}

async function submitLogin(page, username, password) {
  await typeInto(page, 'Username', username);
  await typeInto(page, 'Password', password);
  await page.keyboard.press('Enter');
  await sleep(200);
  await settle(page);
}

async function login(page, username, password) {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await submitLogin(page, username, password);
  return waitText(page, 'Synthetic data - not production');
}

async function dismissNotice(page) {
  await page.evaluate(() => {
    const button = document.querySelector('.notice button.link');
    if (button) button.click();
  });
  await sleep(100);
}

/** Dismisses any old banner, runs the action, then waits for the expected text to appear. */
async function doAndExpect(page, action, expected, timeout = 8000) {
  await dismissNotice(page);
  await action();
  return waitText(page, expected, timeout);
}

async function signOut(page) {
  await click(page, 'Sign out');
  return waitText(page, 'Sign in');
}

async function nav(page, label) {
  await click(page, label);
  await settle(page);
}

async function shot(page, slug) {
  shotNumber += 1;
  lastShot = `${String(shotNumber).padStart(2, '0')}-${slug}.png`;
  await page.screenshot({ path: path.join(SCREEN, lastShot), fullPage: true });
  return lastShot;
}

/** Calls the API directly (used for server-side denial checks and nothing else). */
function apiCall(method, apiPath, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE);
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request({ host: url.hostname, port: url.port, path: `/api${apiPath}`, method, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (err) { json = null; }
        resolve({ status: res.statusCode, body: json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Reads the demo database directly (read-only) to confirm what the UI actions stored. */
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(path.join(ROOT, 'data', 'demo.sqlite'), sqlite3.OPEN_READONLY, (openErr) => {
      if (openErr) { reject(openErr); return; }
      db.all(sql, params, (err, rows) => {
        db.close();
        if (err) reject(err); else resolve(rows);
      });
    });
  });
}

/** Waits for a new file in a download directory and returns its path. */
async function waitForDownload(dir, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const files = fs.readdirSync(dir).filter((f) => !f.endsWith('.crdownload') && !f.endsWith('.tmp'));
    if (files.length) return path.join(dir, files[0]);
    await sleep(200);
  }
  return null;
}

module.exports = {
  ROOT, SCREEN, BASE, BROWSER, results, sleep, todayIso, addDays, loadCredentials, record, track, settle,
  bodyText, waitText, click, typeInto, selectOption, clickRow, clickRowButton, tableRows, navItems,
  submitLogin, login, nav, dismissNotice, doAndExpect, signOut, shot, apiCall, dbAll, waitForDownload, matchesAll,
};
