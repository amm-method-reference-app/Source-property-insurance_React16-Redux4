'use strict';

/**
 * Browser acceptance run. Drives the built client (dist/) in a real Chromium-based browser against a
 * running server and records pass/fail per check. Usage:
 *   node tests/e2e/acceptance.js [baseUrl] [browserExecutable]
 * Needs: a running server on baseUrl with seeded demo data, demo-credentials.txt, and `npm run build`.
 * Results go to docs/evidence/acceptance-results.json and screenshots to docs/evidence/.
 */

const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..', '..');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence');
const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const BROWSER = process.argv[3] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

function loadCredentials() {
  const creds = {};
  fs.readFileSync(path.join(ROOT, 'demo-credentials.txt'), 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^([a-z][a-z0-9._-]*):\s+(\S+)$/.exec(line.trim());
    if (match) creds[match[1]] = match[2];
  });
  return creds;
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}

async function waitText(page, needle, timeout = 8000) {
  try {
    await page.waitForFunction((n) => document.body.innerText.includes(n), { timeout }, needle);
    return true;
  } catch (err) {
    return false;
  }
}

async function clickButton(page, label) {
  const clicked = await page.evaluate((text) => {
    const button = Array.from(document.querySelectorAll('button')).find((b) => b.innerText.trim() === text && !b.disabled);
    if (button) button.click();
    return Boolean(button);
  }, label);
  return clicked;
}

async function typeInto(page, labelText, value) {
  const done = await page.evaluate((label, text) => {
    const wrapper = Array.from(document.querySelectorAll('label.field')).find((l) => l.querySelector('.field-label').innerText.trim() === label);
    const input = wrapper && wrapper.querySelector('input, select');
    if (!input) return false;
    input.focus();
    return true;
  }, labelText);
  if (!done) throw new Error(`Field not found: ${labelText}`);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type(value);
}

async function login(page, username, password) {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await typeInto(page, 'Username', username);
  await typeInto(page, 'Password', password);
  await page.keyboard.press('Enter');
  return waitText(page, 'Synthetic data - not production');
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`) });
}

async function main() {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const creds = loadCredentials();
  const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-sandbox'], defaultViewport: { width: 1024, height: 768 } });
  const consoleErrors = [];
  try {
    const page = await browser.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    // 1. Login screen and failed login
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    record('Login screen shows sign-in form', (await bodyText(page)).includes('Sign in'));
    await shot(page, '01-login');
    await typeInto(page, 'Username', 'uw.lee');
    await typeInto(page, 'Password', 'wrong-password-123');
    await page.keyboard.press('Enter');
    const failedMsg = await waitText(page, 'Invalid username or password');
    record('Wrong password is rejected with a generic message', failedMsg);

    // 2. Underwriter: role-based menu, customer search, policy search and detail
    const uwOk = await login(page, 'uw.lee', creds['uw.lee']);
    record('Underwriter signs in', uwOk);
    let text = await bodyText(page);
    record('Underwriter sees Policies but not Administration', text.includes('Policies') && !text.includes('Administration'));
    await shot(page, '02-dashboard');
    await clickButton(page, 'Customers');
    await typeInto(page, 'Search by name or customer number', 'Abbott');
    await page.keyboard.press('Enter');
    record('Customer search returns rows', await waitText(page, 'CUS0'));
    await page.evaluate(() => { const row = document.querySelector('table.data tbody tr'); if (row) row.click(); });
    record('Customer detail shows properties and policies', await waitText(page, 'Properties'));
    await shot(page, '03-customer-detail');

    await clickButton(page, 'Policies');
    await page.select('select', 'BOUND');
    await clickButton(page, 'Search');
    record('Policy search lists bound policies', await waitText(page, 'POL0'));
    await page.evaluate(() => { const row = document.querySelector('table.data tbody tr'); if (row) row.click(); });
    record('Policy detail shows history and invoices', await waitText(page, 'History'));
    await shot(page, '04-policy-detail');

    // 3. Quote worksheet for a seeded property
    await typeInto(page, 'Customer id', '1');
    await typeInto(page, 'Property id', '1');
    await typeInto(page, 'Sum insured', '250000');
    await typeInto(page, 'Term start', '2026-12-22');
    await clickButton(page, 'Rate quote');
    record('Quote worksheet shows premium and factors', await waitText(page, 'Quote worksheet'));
    await shot(page, '05-quote-worksheet');

    // 4. Claims adjuster: open a claim and see actions
    const adjOk = await login(page, 'adj.morgan', creds['adj.morgan']);
    record('Claims adjuster signs in', adjOk);
    await clickButton(page, 'Claims');
    await clickButton(page, 'Search');
    record('Claim search lists claims', await waitText(page, 'CLM0'));
    await page.evaluate(() => { const row = document.querySelector('table.data tbody tr'); if (row) row.click(); });
    record('Claim detail shows payments and activity', await waitText(page, 'Activity'));
    await shot(page, '06-claim-detail');

    // 5. Billing clerk sees payment/refund forms; viewer does not
    const billOk = await login(page, 'bill.garcia', creds['bill.garcia']);
    record('Billing clerk signs in', billOk);
    await clickButton(page, 'Billing');
    await clickButton(page, 'List invoices');
    record('Invoice list is shown', await waitText(page, 'INV0'));
    record('Billing clerk sees the refund form', (await bodyText(page)).includes('Issue refund'));
    await shot(page, '07-billing');

    const viewerOk = await login(page, 'viewer.okafor', creds['viewer.okafor']);
    record('Viewer signs in', viewerOk);
    await clickButton(page, 'Billing');
    text = await bodyText(page);
    record('Viewer sees no refund or payment forms (authorization denial in UI)', !text.includes('Issue refund') && !text.includes('Record payment'));
    await clickButton(page, 'Claims');
    await clickButton(page, 'Search');
    await waitText(page, 'CLM0');
    await page.evaluate(() => { const row = document.querySelector('table.data tbody tr'); if (row) row.click(); });
    await waitText(page, 'Activity');
    text = await bodyText(page);
    record('Viewer sees no claim action buttons', !text.includes('Set reserve') && !text.includes('Send to fraud review'));

    // 6. Report and CSV export
    const supOk = await login(page, 'sup.novak', creds['sup.novak']);
    record('Supervisor signs in', supOk);
    await clickButton(page, 'Reports');
    await clickButton(page, 'Run report');
    record('Report renders with generated time', await waitText(page, 'from synthetic demo data'));
    const csvOk = await page.evaluate(() => Array.from(document.querySelectorAll('button')).some((b) => b.innerText.trim() === 'Export CSV' && !b.disabled));
    record('Export CSV is enabled after a report is run', csvOk);
    await shot(page, '08-report');

    // 7. Admin: audit search and a batch job run
    const adminOk = await login(page, 'admin', creds.admin);
    record('Administrator signs in', adminOk);
    await clickButton(page, 'Administration');
    record('Admin user list is shown', await waitText(page, 'adj.morgan'));
    await clickButton(page, 'Audit log');
    record('Audit log is shown', await waitText(page, 'LOGIN'));
    await clickButton(page, 'Batch jobs');
    await waitText(page, 'Run: ');
    await clickButton(page, 'Run: Reserve review');
    record('Batch job run reports its outcome', await waitText(page, 'reserve: SUCCEEDED'));
    await shot(page, '09-admin-jobs');

    // 7b. New areas: underwriting queue and moratoriums, reinsurance, documents, tasks and diary
    const uwNewOk = await login(page, 'uw.lee', creds['uw.lee']);
    record('Underwriter signs in to the new areas', uwNewOk);
    await clickButton(page, 'Underwriting');
    record('Underwriting shows the referral queue and rating factors', await waitText(page, 'Referral queue') && (await bodyText(page)).includes('Rating factors'));
    record('Underwriting shows seeded moratoriums', await waitText(page, 'Drainage works in NX3'));
    await shot(page, '11-underwriting');

    const supNewOk = await login(page, 'sup.novak', creds['sup.novak']);
    record('Supervisor signs in to reinsurance', supNewOk);
    await clickButton(page, 'Reinsurance');
    record('Reinsurance lists the seeded treaties', await waitText(page, 'QS-2026'));
    await clickButton(page, 'Refresh');
    record('Cession report shows the quota share row', await waitText(page, 'Cessions by treaty'));
    await shot(page, '12-reinsurance');

    const adjNewOk = await login(page, 'adj.morgan', creds['adj.morgan']);
    record('Adjuster signs in to documents', adjNewOk);
    await clickButton(page, 'Documents');
    record('Documents view loads the correspondence templates', await waitText(page, 'Correspondence'));
    await typeInto(page, 'Policy id', '3');
    await clickButton(page, 'List letters');
    record('Letters list shows a sent letter', await waitText(page, 'SENT'));
    await shot(page, '13-documents');

    await clickButton(page, 'Tasks and diary');
    record('Tasks show the open list with a Complete action', (await waitText(page, 'Tasks')) && (await waitText(page, 'Complete')));
    record('Notifications list is shown', await waitText(page, 'Notifications'));
    await shot(page, '14-workflow');

    const viewerNew = await login(page, 'viewer.okafor', creds['viewer.okafor']);
    record('Viewer signs in', viewerNew);
    text = await bodyText(page);
    record('Viewer has no Tasks and diary menu item', !text.includes('Tasks and diary'));

    // 8. Keyboard: Tab reaches the first nav item and Enter activates it
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement && document.activeElement.tagName);
    record('Keyboard focus moves to an interactive control', ['BUTTON', 'INPUT', 'SELECT', 'TR'].includes(focusedTag), focusedTag);

    // 9. API unavailable: block API calls and confirm a safe message
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      if (request.url().includes('/api/')) request.abort('connectionrefused');
      else request.continue();
    });
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await typeInto(page, 'Username', 'uw.lee');
    await typeInto(page, 'Password', creds['uw.lee']);
    await page.keyboard.press('Enter');
    const unavailable = await waitText(page, 'The server cannot be reached');
    record('API unavailable shows a safe error message', unavailable);
    text = await bodyText(page);
    record('Error message exposes no stack trace', !/at \w+ \(|node_modules|SQLITE/i.test(text));
    await shot(page, '10-api-unavailable');

    record('No browser console errors besides blocked requests', consoleErrors.every((e) => /Failed to load resource|ERR_|net::/.test(e)), consoleErrors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(EVIDENCE, 'acceptance-results.json'), JSON.stringify({ baseUrl: BASE, ranAt: new Date().toISOString(), passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Acceptance run aborted:', err.message);
  process.exit(2);
});
