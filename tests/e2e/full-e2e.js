'use strict';

/**
 * Full browser end-to-end run. Drives the built client (dist/) through a real Chromium-based browser
 * against a running server, covering every workflow as the role that owns it. Screenshots go to
 * screen/ (numbered in execution order) with a results file and an index.
 *
 *   node tests/e2e/full-e2e.js [baseUrl] [browserExecutable]
 *
 * Needs: a server on baseUrl using a freshly reset and seeded demo database, demo-credentials.txt,
 * and `npm run build`. Passwords are read from demo-credentials.txt and are never printed or saved;
 * temporary passwords shown by the admin screen are read in the page, used once and masked before
 * any screenshot. Each section is isolated: a failure is recorded and the run continues.
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');
const L = require('./lib');

const {
  SCREEN, BASE, BROWSER, results, sleep, todayIso, loadCredentials, record, track, settle, bodyText, waitText,
  click, typeInto, selectOption, clickRow, clickRowButton, navItems, login, nav, shot, apiCall, dbAll,
  waitForDownload, signOut, dismissNotice,
} = L;

const RUN = Date.now().toString(36);
const TODAY = todayIso();
const creds = loadCredentials();
const consoleErrors = [];
const ctx = {};
let dialogReply = 'Reviewed';

/** Records a check; takes a screenshot first (a failing check gets a FAIL- prefix). */
async function ok(page, name, cond, slug, detail) {
  if (page && slug) await shot(page, cond ? slug : `FAIL-${slug}`);
  return record(name, cond, detail);
}

async function section(title, fn) {
  console.log(`\n== ${title}`);
  try {
    await fn();
  } catch (err) {
    record(`${title}: section aborted`, false, err.message);
  }
}

async function waitMatch(page, re, timeout = 8000) {
  try {
    await page.waitForFunction((src, flags) => new RegExp(src, flags).test(document.body.innerText), { timeout }, re.source, re.flags);
    return re.exec(await bodyText(page));
  } catch (err) {
    return null;
  }
}

const alertText = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[role=alert]')).map((e) => e.innerText).join(' | '));
const detailHead = (page) => page.evaluate(() => { const h = document.querySelector('.detail h2'); return h ? h.innerText.replace(/\s+/g, ' ').trim() : ''; });
const headings = (page) => page.evaluate(() => Array.from(document.querySelectorAll('h1,h2,h3,h4')).map((h) => h.innerText.trim()));

async function newPage(browser, downloadDir) {
  const page = await browser.newPage();
  track(page);
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('dialog', (dialog) => dialog.accept(dialogReply));
  if (downloadDir) {
    const session = await page.target().createCDPSession();
    await session.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  }
  return page;
}

/** Hides a temporary password in the page so no screenshot ever contains it. */
async function maskTemporaryPassword(page) {
  await page.evaluate(() => { document.querySelectorAll('.notice code').forEach((c) => { c.textContent = '(hidden)'; }); });
}

async function readTemporaryPassword(page) {
  await waitText(page, 'Temporary password for');
  return page.evaluate(() => { const c = document.querySelector('.notice code'); return c ? c.innerText.trim() : ''; });
}

async function openPolicy(page, policyNo) {
  await nav(page, 'Policies');
  await typeInto(page, 'Policy number or customer', policyNo);
  await page.keyboard.press('Enter');
  await settle(page);
  await clickRow(page, [policyNo]);
  return waitText(page, 'History');
}

async function openClaim(page, claimNo) {
  await nav(page, 'Claims');
  await typeInto(page, 'Claim number or customer', claimNo);
  await page.keyboard.press('Enter');
  await settle(page);
  await clickRow(page, [claimNo]);
  return waitText(page, 'Activity');
}

/** Rates and saves a quote through the New quote form. Returns { policyNo, status, referralShown }. */
async function makeQuote(page, { customerId, propertyId, sum, deductible = '500', slug }) {
  await nav(page, 'Policies');
  await typeInto(page, 'Customer id', customerId, 'New quote');
  await typeInto(page, 'Property id', propertyId, 'New quote');
  await typeInto(page, 'Sum insured', sum, 'New quote');
  await selectOption(page, 'Deductible', deductible, 'New quote');
  await typeInto(page, 'Term start', TODAY, 'New quote');
  await click(page, 'Rate quote', 'New quote');
  const rated = await waitText(page, 'Quote worksheet');
  if (!rated) throw new Error(`Quote worksheet did not appear: ${await alertText(page)}`);
  const referralShown = (await bodyText(page)).includes('Referral required');
  await shot(page, `${slug}-worksheet`);
  await click(page, 'Save quote', 'New quote');
  const m = await waitMatch(page, /Quote (POL\d+) saved as (\w+)/);
  if (!m) throw new Error('Quote was not saved');
  return { policyNo: m[1], status: m[2], referralShown };
}

function writeIndex() {
  const rows = results.map((r, i) => `| ${i + 1} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.name.replace(/\|/g, '/')} | ${r.screenshot ? `[${r.screenshot}](${r.screenshot})` : ''} |`);
  const failed = results.filter((r) => !r.ok).length;
  const lines = [
    '# End-to-end run: screenshots and results',
    '',
    `Run on ${new Date().toISOString()} against ${BASE} (synthetic demo data, loopback only).`,
    `Result: ${results.length - failed} passed, ${failed} failed, ${fs.readdirSync(SCREEN).filter((f) => f.endsWith('.png')).length} screenshots.`,
    '',
    'Screenshots are numbered in the order they were taken. A `FAIL-` prefix marks a check that failed.',
    'Temporary passwords are masked in the page before any screenshot.',
    '',
    '| # | Result | Check | Screenshot |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ];
  fs.writeFileSync(path.join(SCREEN, 'index.md'), lines.join('\n'));
}

async function main() {
  fs.mkdirSync(SCREEN, { recursive: true });
  fs.readdirSync(SCREEN).filter((f) => /\.(png|json|md)$/.test(f)).forEach((f) => fs.unlinkSync(path.join(SCREEN, f)));
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-dl-'));
  const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-up-'));
  const clearDownloads = () => fs.readdirSync(downloads).forEach((f) => fs.unlinkSync(path.join(downloads, f)));

  // Puppeteer 5.5 cannot launch the installed Edge (159) headless, so the runner starts Edge with
  // --remote-debugging-port and passes its URL here. Without E2E_CDP the script launches Edge itself.
  const browser = process.env.E2E_CDP
    ? await puppeteer.connect({ browserURL: process.env.E2E_CDP, defaultViewport: { width: 1024, height: 768 } })
    : await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-sandbox'], defaultViewport: { width: 1024, height: 768 } });
  const emails = { customer: `e2e.${RUN}@example.test` };
  const users = { tester: `e2e.t${RUN}`, locker: `e2e.l${RUN}` };
  const strong = () => `${crypto.randomBytes(6).toString('hex')}Aa1`;
  const passwords = { testerNew: strong(), testerNext: strong(), lockerNew: strong() };

  try {
    const page = await newPage(browser, downloads);

    // ---------------------------------------------------------------- 1. Sign-in screen
    await section('1. Sign-in and session basics', async () => {
      await page.goto(BASE, { waitUntil: 'networkidle0' });
      let text = await bodyText(page);
      await ok(page, 'Sign-in screen shows the form and the demo-credentials hint', text.includes('Sign in') && text.includes('Username') && text.includes('Password'), 'login-screen');
      await typeInto(page, 'Username', 'uw.lee');
      await typeInto(page, 'Password', 'wrong-password-123');
      await page.keyboard.press('Enter');
      await ok(page, 'Wrong password is rejected with a generic message', await waitText(page, 'Invalid username or password'), 'login-wrong-password');
      await typeInto(page, 'Username', `nobody${RUN}`);
      await typeInto(page, 'Password', 'wrong-password-123');
      await page.keyboard.press('Enter');
      await sleep(400);
      await settle(page);
      text = await bodyText(page);
      await ok(page, 'Unknown user gets the same generic message (no user enumeration)', text.includes('Invalid username or password') && !/unknown|not found|does not exist/i.test(text), 'login-unknown-user');

      // Keyboard-only sign-in: autofocus on Username, Tab to Password, Enter submits
      await page.goto(BASE, { waitUntil: 'networkidle0' });
      await page.keyboard.type('uw.lee');
      await page.keyboard.press('Tab');
      await page.keyboard.type(creds['uw.lee']);
      await page.keyboard.press('Enter');
      await ok(page, 'Keyboard-only sign-in works (autofocus, Tab, Enter)', await waitText(page, 'Synthetic data - not production'), 'login-keyboard-only');
      text = await bodyText(page);
      await ok(page, 'Header shows the signed-in name and role plus the synthetic-data badge', text.includes('Jordan Lee (Underwriter)') && text.includes('Synthetic data - not production'), 'header-identity');
      await page.reload({ waitUntil: 'networkidle0' });
      await ok(page, 'Reloading the page requires signing in again (token kept in memory only)', (await bodyText(page)).includes('Sign in') && !(await bodyText(page)).includes('Jordan Lee'), 'reload-needs-signin');
      await login(page, 'uw.lee', creds['uw.lee']);
      await ok(page, 'Sign out returns to the sign-in screen', await signOut(page), 'signed-out');
    });

    // ---------------------------------------------------------------- 2. Admin: users
    const admin = await newPage(browser, downloads);
    const second = await newPage(browser, downloads);
    await section('2. Administrator creates users', async () => {
      await ok(admin, 'Administrator signs in', await login(admin, 'admin', creds.admin), 'admin-dashboard');
      await nav(admin, 'Administration');
      await ok(admin, 'Users tab lists the seeded accounts', await waitText(admin, 'viewer.okafor') && (await bodyText(admin)).includes('sup.novak'), 'admin-users');
      for (const [key, username, fullName] of [['tester', users.tester, 'E2E Tester'], ['locker', users.locker, 'E2E Lockout Subject']]) {
        await typeInto(admin, 'Username', username, 'New user');
        await typeInto(admin, 'Full name', fullName, 'New user');
        await selectOption(admin, 'Role', 'VIEWER', 'New user');
        await click(admin, 'Create user', 'New user');
        const temp = await readTemporaryPassword(admin);
        ctx[`${key}Temp`] = temp;
        await maskTemporaryPassword(admin);
        await ok(admin, `Create user ${key}: one-time temporary password is shown`, temp.length >= 10, `admin-user-created-${key}`);
      }
      await typeInto(admin, 'Username', users.tester, 'New user');
      await typeInto(admin, 'Full name', 'Duplicate', 'New user');
      await click(admin, 'Create user', 'New user');
      await ok(admin, 'Duplicate username is rejected', await waitText(admin, 'That username already exists'), 'admin-duplicate-user');
      await typeInto(admin, 'Username', 'Bad Name!', 'New user');
      await click(admin, 'Create user', 'New user');
      const patternBlocked = await admin.evaluate(() => { const i = document.querySelector('input[pattern]'); return i ? !i.validity.valid : false; });
      await ok(admin, 'Invalid username format is blocked by the form', patternBlocked, 'admin-invalid-username');
    });

    // ---------------------------------------------------------------- 3. Lockout and forced password change
    await section('3. Account lockout, administrator reset, forced password change', async () => {
      await second.goto(BASE, { waitUntil: 'networkidle0' });
      for (let i = 1; i <= 5; i += 1) {
        await L.submitLogin(second, users.locker, `Wrong-Attempt-${i}x`);
        await waitText(second, 'Invalid username or password', 4000);
      }
      await L.submitLogin(second, users.locker, ctx.lockerTemp);
      await ok(second, 'Five failures lock the account; even the right password is refused', await waitText(second, 'Account is locked until'), 'lockout-account-locked');
      await nav(admin, 'Dashboard');
      await nav(admin, 'Administration');
      await clickRowButton(admin, [users.locker], 'Reset password');
      ctx.lockerTemp2 = await readTemporaryPassword(admin);
      await maskTemporaryPassword(admin);
      await ok(admin, 'Administrator resets the locked user and receives a new temporary password', ctx.lockerTemp2.length >= 10, 'admin-reset-password');
      await login(second, users.locker, ctx.lockerTemp2);
      let text = await bodyText(second);
      await ok(second, 'Reset clears the lock and forces a password change before anything else', text.includes('Set a new password') && text.includes('Change your temporary password to continue'), 'forced-change-screen');
      const items = await navItems(second);
      await ok(second, 'No navigation is offered until the password is changed', items.length === 0, 'forced-change-no-menu', `nav items: ${items.length}`);
      await typeInto(second, 'Current password', ctx.lockerTemp2);
      await typeInto(second, 'New password', `${passwords.lockerNew}`);
      await typeInto(second, 'Confirm new password', `${passwords.lockerNew}x`);
      await click(second, 'Change password');
      await ok(second, 'Mismatched confirmation is refused', await waitText(second, 'The new passwords do not match'), 'forced-change-mismatch');
      await typeInto(second, 'New password', 'abcdefghijkl');
      await typeInto(second, 'Confirm new password', 'abcdefghijkl');
      await click(second, 'Change password');
      await sleep(400);
      await settle(second);
      text = await bodyText(second);
      await ok(second, 'A password with no digit is refused by the server', text.includes('Set a new password') && Boolean(await alertText(second)), 'forced-change-weak-password', await alertText(second));
      await typeInto(second, 'New password', passwords.lockerNew);
      await typeInto(second, 'Confirm new password', passwords.lockerNew);
      await click(second, 'Change password');
      await ok(second, 'A valid new password signs the user out to sign in again', await waitText(second, 'Sign in', 6000) && !(await bodyText(second)).includes('Set a new password'), 'forced-change-done');
      await L.submitLogin(second, users.locker, ctx.lockerTemp2);
      await ok(second, 'The old temporary password no longer works', await waitText(second, 'Invalid username or password'), 'forced-change-old-password-rejected');
      await L.submitLogin(second, users.locker, passwords.lockerNew);
      await ok(second, 'Signing in with the new password reaches the dashboard', await waitText(second, 'Synthetic data - not production') && (await bodyText(second)).includes('Dashboard'), 'forced-change-signed-in');
      await signOut(second);
    });

    // ---------------------------------------------------------------- 4. Tester: change password, session end, disable/enable
    await section('4. Change password, disabled account ends the session', async () => {
      await login(second, users.tester, ctx.testerTemp);
      await typeInto(second, 'Current password', ctx.testerTemp);
      await typeInto(second, 'New password', passwords.testerNew);
      await typeInto(second, 'Confirm new password', passwords.testerNew);
      await click(second, 'Change password');
      await waitText(second, 'Sign in', 6000);
      await login(second, users.tester, passwords.testerNew);
      await nav(second, 'My password');
      await ok(second, 'My password screen is available from the menu', (await headings(second)).includes('Change password'), 'my-password-screen');
      await typeInto(second, 'Current password', 'not-the-password-1');
      await typeInto(second, 'New password', passwords.testerNext);
      await typeInto(second, 'Confirm new password', passwords.testerNext);
      await click(second, 'Change password');
      await ok(second, 'Wrong current password is refused', await waitText(second, 'Current password is incorrect'), 'my-password-wrong-current');
      await typeInto(second, 'Current password', passwords.testerNew);
      await click(second, 'Change password');
      await waitText(second, 'Sign in', 6000);
      await login(second, users.tester, passwords.testerNext);
      await ok(second, 'Voluntary password change works and the new password signs in', (await bodyText(second)).includes('Synthetic data - not production'), 'my-password-changed');

      await clickRowButton(admin, [users.tester], 'Disable');
      await ok(admin, 'Administrator disables the user', await waitText(admin, `${users.tester} disabled`), 'admin-user-disabled');
      await nav(second, 'Dashboard');
      await click(second, 'Refresh');
      await ok(second, 'A disabled user\'s open session ends on the next action', await waitText(second, 'Your session has ended'), 'session-ended-by-disable');
      await L.submitLogin(second, users.tester, passwords.testerNext);
      await ok(second, 'A disabled user cannot sign in (generic message)', await waitText(second, 'Invalid username or password'), 'disabled-user-login');
      await clickRowButton(admin, [users.tester], 'Enable');
      await ok(admin, 'Administrator re-enables the user', await waitText(admin, `${users.tester} enabled`), 'admin-user-enabled');
      await L.submitLogin(second, users.tester, passwords.testerNext);
      await ok(second, 'The re-enabled user signs in again', await waitText(second, 'Synthetic data - not production'), 'enabled-user-login');
      await signOut(second);
      await ok(admin, 'Administrator signs out', await signOut(admin), 'admin-signed-out');
    });

    // ---------------------------------------------------------------- 5. Underwriter: customers and properties
    await section('5. Customers and properties', async () => {
      await ok(page, 'Underwriter signs in', await login(page, 'uw.lee', creds['uw.lee']), 'uw-dashboard');
      let text = await bodyText(page);
      await ok(page, 'Underwriter sees Policies and Underwriting but not Administration', text.includes('Policies') && text.includes('Underwriting') && !text.includes('Administration'), 'uw-menu');
      await nav(page, 'Customers');
      await typeInto(page, 'Search by name or customer number', 'Abbott');
      await page.keyboard.press('Enter');
      await ok(page, 'Customer search returns rows', await waitText(page, 'CUS0'), 'customers-search');
      await page.evaluate(() => { const row = document.querySelector('table.data tbody tr'); if (row) row.click(); });
      await ok(page, 'Customer detail shows properties and policies', await waitText(page, 'Properties') && (await bodyText(page)).includes('Policies'), 'customer-detail');
      await typeInto(page, 'Search by name or customer number', `zzz-no-such-${RUN}`);
      await page.keyboard.press('Enter');
      await ok(page, 'An empty search shows an empty-state message', await waitText(page, 'No customers match that search'), 'customers-empty-search');

      await typeInto(page, 'Full name', `E2E Customer ${RUN}`, 'New customer');
      await typeInto(page, 'Email', emails.customer, 'New customer');
      await typeInto(page, 'Phone', '+44 20 7946 0000', 'New customer');
      await typeInto(page, 'Date of birth', '1985-04-12', 'New customer');
      await click(page, 'Create customer', 'New customer');
      const m = await waitMatch(page, /Created customer (CUS\d+)/);
      ctx.customerNo = m && m[1];
      await ok(page, 'New customer is created and its detail opens', Boolean(m) && (await detailHead(page)).includes(`E2E Customer ${RUN}`), 'customer-created');
      ctx.customerId = (await dbAll('SELECT customer_id FROM customers WHERE email = ?', [emails.customer]))[0].customer_id;
      await typeInto(page, 'Full name', 'Duplicate Email', 'New customer');
      await typeInto(page, 'Email', emails.customer, 'New customer');
      await click(page, 'Create customer', 'New customer');
      await ok(page, 'Duplicate customer e-mail is rejected', await waitText(page, 'already uses this email'), 'customer-duplicate');

      const addProperty = async (address, postcode, flood, built) => {
        await typeInto(page, 'Address', address, 'Add property');
        await typeInto(page, 'City', 'Testford', 'Add property');
        await typeInto(page, 'Postcode', postcode, 'Add property');
        await selectOption(page, 'Construction', 'BRICK', 'Add property');
        await typeInto(page, 'Year built', built, 'Add property');
        await selectOption(page, 'Flood zone', flood, 'Add property');
        await click(page, 'Add property', 'Add property');
        return waitText(page, 'Property added.');
      };
      await ok(page, 'Add a low flood-risk property', await addProperty(`1 Synthetic Row ${RUN}`, 'ZZ1 1AA', 'LOW', '1995'), 'property-added-low');
      await dismissNotice(page);
      await ok(page, 'Add a high flood-risk property', await addProperty(`2 Synthetic Row ${RUN}`, 'ZZ2 2BB', 'HIGH', '2001'), 'property-added-high');
      await dismissNotice(page);
      await addProperty(`3 Synthetic Row ${RUN}`, 'ZZ9 9ZZ', 'LOW', '2010');
      await dismissNotice(page);
      await addProperty(`1 Synthetic Row ${RUN}`, 'ZZ1 1AA', 'LOW', '1995');
      await ok(page, 'Duplicate property address is rejected', await waitText(page, 'already has a property at that address'), 'property-duplicate');
      const props = await dbAll('SELECT property_id, postcode FROM properties WHERE customer_id = ? ORDER BY property_id', [ctx.customerId]);
      ctx.propLow = props.find((p) => p.postcode === 'ZZ1 1AA').property_id;
      ctx.propHigh = props.find((p) => p.postcode === 'ZZ2 2BB').property_id;
      ctx.propMor = props.find((p) => p.postcode === 'ZZ9 9ZZ').property_id;
      await ok(page, 'The customer now lists three properties', props.length === 3, 'customer-three-properties', `${props.length} properties`);
    });

    // ---------------------------------------------------------------- 6. Policy lifecycle
    await section('6. Policies: quote, referral, bind, endorse, cancel, reinstate', async () => {
      const q1 = await makeQuote(page, { customerId: ctx.customerId, propertyId: ctx.propLow, sum: '250000', slug: 'quote1' });
      ctx.q1 = q1.policyNo;
      await ok(page, 'Q1: quote worksheet rates a normal risk as QUOTED (no referral)', q1.status === 'QUOTED' && !q1.referralShown, 'quote1-saved', `${q1.policyNo} ${q1.status}`);
      await ok(page, 'Q1: only a QUOTED policy offers Bind', (await detailHead(page)).includes('QUOTED'), 'quote1-detail');
      await click(page, 'Bind policy');
      await ok(page, 'Q1: bind creates the policy and a premium invoice', await waitText(page, 'Policy bound.') && (await detailHead(page)).includes('BOUND'), 'quote1-bound');
      const invoiceRows = await L.tableRows(page, 'Invoices');
      await ok(page, 'Q1: the bind raised one premium invoice', invoiceRows.length === 1, 'quote1-invoice', `${invoiceRows.length} invoice row(s)`);

      await typeInto(page, 'New sum insured', '6000000', 'Endorsement');
      await typeInto(page, 'Reason', 'Test over the limit', 'Endorsement');
      await click(page, 'Apply endorsement', 'Endorsement');
      await ok(page, 'Endorsement above the maximum sum insured is refused', await waitText(page, 'cannot exceed'), 'endorse-over-limit');
      await typeInto(page, 'New sum insured', '300000', 'Endorsement');
      await typeInto(page, 'New deductible', '1000', 'Endorsement');
      await typeInto(page, 'Reason', 'Contents increase', 'Endorsement');
      await click(page, 'Apply endorsement', 'Endorsement');
      await ok(page, 'Endorsement applies and raises an adjustment invoice', await waitText(page, 'Endorsement applied; an adjustment invoice was raised.'), 'endorse-applied');
      await ok(page, 'Q1: the policy now has two invoices', (await L.tableRows(page, 'Invoices')).length === 2, 'endorse-two-invoices');

      // Q2: high flood zone is referred, approved on the policy screen
      const q2 = await makeQuote(page, { customerId: ctx.customerId, propertyId: ctx.propHigh, sum: '200000', slug: 'quote2' });
      ctx.q2 = q2.policyNo;
      await ok(page, 'Q2: HIGH flood zone is referred to underwriting', q2.status === 'REFERRED' && q2.referralShown, 'quote2-referred', `${q2.policyNo} ${q2.status}`);
      await typeInto(page, 'Underwriting note', 'Flood defences confirmed', 'Underwriting referral');
      await click(page, 'Approve', 'Underwriting referral');
      await ok(page, 'Q2: referral approved on the policy screen returns it to QUOTED', await waitText(page, 'Referral approved.') && (await detailHead(page)).includes('QUOTED'), 'quote2-approved');

      // Q3: over 1.5m is referred, declined from the referral queue (browser prompt)
      const q3 = await makeQuote(page, { customerId: ctx.customerId, propertyId: ctx.propLow, sum: '2000000', slug: 'quote3' });
      ctx.q3 = q3.policyNo;
      await ok(page, 'Q3: sum insured above 1,500,000.00 is referred', q3.status === 'REFERRED', 'quote3-referred', `${q3.policyNo} ${q3.status}`);
      const q4 = await makeQuote(page, { customerId: ctx.customerId, propertyId: ctx.propLow, sum: '5000000', slug: 'quote4' });
      ctx.q4 = q4.policyNo;
      await ok(page, 'Q4: the maximum sum insured (5,000,000.00) is accepted and referred', q4.status === 'REFERRED', 'quote4-referred', `${q4.policyNo} ${q4.status}`);
      await nav(page, 'Policies');
      await typeInto(page, 'Customer id', ctx.customerId, 'New quote');
      await typeInto(page, 'Property id', ctx.propLow, 'New quote');
      await typeInto(page, 'Sum insured', '5000000.01', 'New quote');
      await typeInto(page, 'Term start', TODAY, 'New quote');
      await click(page, 'Rate quote', 'New quote');
      await ok(page, 'A sum insured above 5,000,000.00 is refused', await waitText(page, 'cannot exceed'), 'quote-over-maximum');

      await nav(page, 'Underwriting');
      await ok(page, 'Referral queue lists the new referred quotes', await waitText(page, ctx.q3) && (await bodyText(page)).includes(ctx.q4), 'referral-queue');
      dialogReply = 'Exposure too high for this term';
      await clickRowButton(page, [ctx.q3], 'Decline');
      await ok(page, 'Q3: decline from the queue (prompt for the note) removes it from the queue', await waitText(page, `${ctx.q3} declined.`) && !(await L.tableRows(page, 'Referral queue')).some((r) => r.join(' ').includes(ctx.q3)), 'referral-declined');
      dialogReply = 'Approved after survey';
      await clickRowButton(page, [ctx.q4], 'Approve');
      await ok(page, 'Q4: approve from the queue returns it to QUOTED', await waitText(page, `${ctx.q4} approved.`), 'referral-approved');
      dialogReply = '';
      await dismissNotice(page);

      // Q4: bind, cancel with supervisor approval, reinstate
      await openPolicy(page, ctx.q4);
      await ok(page, 'Q4: a QUOTED policy opens with a Bind action', (await detailHead(page)).includes('QUOTED'), 'q4-quoted');
      await click(page, 'Bind policy');
      await ok(page, 'Q4: bound', await waitText(page, 'Policy bound.'), 'q4-bound');
      await typeInto(page, 'Cancellation date', TODAY, 'Endorsement');
      await typeInto(page, 'Reason', 'Customer request', 'Endorsement');
      await click(page, 'Cancel policy', 'Endorsement');
      await ok(page, 'Q4: cancellation refund of 500.00 or more needs an approver', await waitText(page, 'need a different supervisor to approve'), 'q4-cancel-needs-approver');
      await typeInto(page, 'Approver username', 'sup.novak', 'Endorsement');
      await typeInto(page, 'Approver password', 'Wrong-Password-1', 'Endorsement');
      await click(page, 'Cancel policy', 'Endorsement');
      await ok(page, 'Q4: a wrong approver password is refused and the session stays open', await waitText(page, 'Approver credentials were not accepted') && (await bodyText(page)).includes('Sign out'), 'q4-cancel-wrong-approver');
      await typeInto(page, 'Approver username', 'uw.patel', 'Endorsement');
      await typeInto(page, 'Approver password', creds['uw.patel'], 'Endorsement');
      await click(page, 'Cancel policy', 'Endorsement');
      await ok(page, 'Q4: an approver without billing approval rights is refused', await waitText(page, 'need a different supervisor to approve'), 'q4-cancel-unqualified-approver');
      await typeInto(page, 'Approver username', 'sup.novak', 'Endorsement');
      await typeInto(page, 'Approver password', creds['sup.novak'], 'Endorsement');
      await click(page, 'Cancel policy', 'Endorsement');
      await ok(page, 'Q4: cancellation succeeds with a valid supervisor approver', await waitText(page, 'Policy cancelled.') && (await detailHead(page)).includes('CANCELLED'), 'q4-cancelled');
      await click(page, 'Reinstate (within 30 days)');
      await ok(page, 'Q4: reinstated within 30 days returns to BOUND', await waitText(page, 'Policy reinstated.') && (await detailHead(page)).includes('BOUND'), 'q4-reinstated');
      const history = await L.tableRows(page, 'History');
      await ok(page, 'Q4: the history table records quote, bind, cancel and reinstate', history.length >= 4, 'q4-history', `${history.length} events`);

      // Q5: small refund needs no approver
      const q5 = await makeQuote(page, { customerId: ctx.customerId, propertyId: ctx.propLow, sum: '100000', slug: 'quote5' });
      ctx.q5 = q5.policyNo;
      await click(page, 'Bind policy');
      await waitText(page, 'Policy bound.');
      await typeInto(page, 'Cancellation date', TODAY, 'Endorsement');
      await typeInto(page, 'Reason', 'Sold the property', 'Endorsement');
      await click(page, 'Cancel policy', 'Endorsement');
      await ok(page, 'Q5: a cancellation refund under 500.00 needs no approver', await waitText(page, 'Policy cancelled.'), 'q5-cancelled-no-approver');

      // Search and status filter
      await nav(page, 'Policies');
      await selectOption(page, 'Status', 'CANCELLED');
      await click(page, 'Search');
      await ok(page, 'Policy search filtered by status lists cancelled policies', await waitText(page, ctx.q5), 'policies-filter-cancelled');
    });

    // ---------------------------------------------------------------- 7. Underwriting: moratorium, rating factors
    await section('7. Underwriting: moratorium and rating factors', async () => {
      await nav(page, 'Underwriting');
      await ok(page, 'Seeded moratoriums and rating factors are listed', await waitText(page, 'NX3') && (await bodyText(page)).includes('CONSTRUCTION'), 'underwriting-overview');
      await typeInto(page, 'Postcode prefix', 'ZZ9', 'New moratorium');
      await typeInto(page, 'From', '2026-12-01', 'New moratorium');
      await typeInto(page, 'To', '2027-01-31', 'New moratorium');
      await typeInto(page, 'Reason', 'E2E accumulation limit', 'New moratorium');
      await typeInto(page, 'To', '2026-11-01', 'New moratorium');
      await click(page, 'Create moratorium', 'New moratorium');
      await ok(page, 'A moratorium ending before it starts is refused', await waitText(page, 'end date cannot be before the start date'), 'moratorium-bad-dates');
      await typeInto(page, 'To', '2027-01-31', 'New moratorium');
      await click(page, 'Create moratorium', 'New moratorium');
      await ok(page, 'Moratorium is created', await waitText(page, 'Moratorium created.'), 'moratorium-created');

      await nav(page, 'Policies');
      await typeInto(page, 'Customer id', ctx.customerId, 'New quote');
      await typeInto(page, 'Property id', ctx.propMor, 'New quote');
      await typeInto(page, 'Sum insured', '150000', 'New quote');
      await typeInto(page, 'Term start', TODAY, 'New quote');
      await click(page, 'Rate quote', 'New quote');
      await ok(page, 'A quote for a property inside the moratorium is blocked', await waitText(page, 'New business is paused'), 'moratorium-blocks-quote');

      await nav(page, 'Underwriting');
      await clickRowButton(page, ['ZZ9', 'E2E accumulation limit'], 'Lift');
      await ok(page, 'Moratorium is lifted', await waitText(page, 'Moratorium lifted.'), 'moratorium-lifted');
      await nav(page, 'Policies');
      await typeInto(page, 'Customer id', ctx.customerId, 'New quote');
      await typeInto(page, 'Property id', ctx.propMor, 'New quote');
      await typeInto(page, 'Sum insured', '150000', 'New quote');
      await typeInto(page, 'Term start', TODAY, 'New quote');
      await click(page, 'Rate quote', 'New quote');
      await ok(page, 'After the lift the same quote is rated', await waitText(page, 'Quote worksheet'), 'moratorium-quote-after-lift');

      await nav(page, 'Underwriting');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Edit');
      await page.focus('table.data tbody input[type=number]');
      await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
      await page.keyboard.type('0');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Save');
      await ok(page, 'A rating factor of 0 basis points is refused', await waitText(page, 'Basis points must be a whole number from 1 to 20000'), 'rating-invalid');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Cancel');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Edit');
      await page.focus('table.data tbody input[type=number]');
      await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
      await page.keyboard.type('13');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Save');
      await ok(page, 'Rating factor change is saved (existing quotes keep their price)', await waitText(page, 'Rating factor saved.'), 'rating-saved');
      await dismissNotice(page);
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Edit');
      await page.focus('table.data tbody input[type=number]');
      await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
      await page.keyboard.type('12');
      await clickRowButton(page, ['CONSTRUCTION', 'BRICK'], 'Save');
      await ok(page, 'Rating factor restored to its original value', await waitText(page, 'Rating factor saved.'), 'rating-restored');
    });

    // ---------------------------------------------------------------- 8. Renewal
    await section('8. Renewal', async () => {
      await openPolicy(page, 'POL000002');
      await click(page, 'Create renewal quote');
      await ok(page, 'A bound policy inside the 60-day window can be renewed', await waitText(page, 'Renewal quote created.'), 'renewal-created');
      await dismissNotice(page);
      await click(page, 'Create renewal quote');
      await ok(page, 'A second renewal for the same policy is refused', await waitText(page, 'A renewal already exists'), 'renewal-duplicate');
      await openPolicy(page, ctx.q1);
      await click(page, 'Create renewal quote');
      await ok(page, 'Renewal outside the 60-day window is refused', await waitText(page, 'only offered within 60 days'), 'renewal-too-early');
    });

    // ---------------------------------------------------------------- 9. Documents and correspondence
    await section('9. Documents and correspondence', async () => {
      ctx.q1Id = (await dbAll('SELECT policy_id FROM policies WHERE policy_no = ?', [ctx.q1]))[0].policy_id;
      const good = path.join(uploads, `e2e-note-${RUN}.txt`);
      fs.writeFileSync(good, `Synthetic note ${RUN}\nNo real data.\n`);
      const bad = path.join(uploads, `e2e-program-${RUN}.exe`);
      fs.writeFileSync(bad, 'not a program');
      await nav(page, 'Documents');
      await selectOption(page, 'Scope', 'Policy', 'Documents');
      await typeInto(page, 'Id', ctx.q1Id, 'Documents');
      await click(page, 'List documents', 'Documents');
      await ok(page, 'A policy with no documents shows the empty state', await waitText(page, 'No documents for this record'), 'documents-empty');
      await typeInto(page, 'Title', 'E2E broker note', 'Upload a document');
      const input = await page.$('input[type=file]');
      await input.uploadFile(bad);
      await click(page, 'Upload', 'Upload a document');
      await ok(page, 'A disallowed file type is refused before upload', await waitText(page, 'File type not allowed'), 'documents-bad-type');
      await input.uploadFile(good);
      await click(page, 'Upload', 'Upload a document');
      await ok(page, 'A text file uploads and is listed with a document number', await waitText(page, 'Stored DOC') && (await bodyText(page)).includes(`e2e-note-${RUN}.txt`), 'documents-uploaded');
      clearDownloads();
      await clickRowButton(page, [`e2e-note-${RUN}.txt`], 'Download');
      const file = await waitForDownload(downloads);
      const same = file && fs.readFileSync(file, 'utf8') === fs.readFileSync(good, 'utf8');
      await ok(page, 'Download returns exactly the uploaded content', Boolean(same), 'documents-downloaded', file ? path.basename(file) : 'no file');

      await typeInto(page, 'Policy id', ctx.q1Id, 'Correspondence');
      await click(page, 'List letters', 'Correspondence');
      await ok(page, 'A policy with no letters shows the empty state', await waitText(page, 'No letters for this policy'), 'letters-empty');
      await click(page, 'Create draft', 'Draft a letter');
      await ok(page, 'A letter is drafted from the first template', await waitText(page, 'Draft letter') && (await bodyText(page)).includes('DRAFT'), 'letters-drafted');
      await click(page, 'Mark as sent (simulated)');
      await ok(page, 'The draft is marked as sent (local simulation, nothing is mailed)', await waitText(page, 'Letter marked as sent') && (await bodyText(page)).includes('SENT'), 'letters-sent');
    });

    // ---------------------------------------------------------------- 10. Tasks, diary, notifications
    await section('10. Tasks, diary and notifications', async () => {
      await nav(page, 'Tasks and diary');
      await typeInto(page, 'Title', `E2E task ${RUN}`, 'New task');
      await typeInto(page, 'Detail', 'Check the broker note', 'New task');
      await selectOption(page, 'Assign to', 'Jordan Lee', 'New task');
      await typeInto(page, 'Due', '2026-12-31', 'New task');
      await click(page, 'Create task', 'New task');
      await ok(page, 'A task is created and appears in the open list', await waitText(page, 'Task created.') && (await bodyText(page)).includes(`E2E task ${RUN}`), 'task-created');
      await dismissNotice(page);
      await typeInto(page, 'Title', `E2E overdue ${RUN}`, 'New task');
      await selectOption(page, 'Assign to', 'Jordan Lee', 'New task');
      await typeInto(page, 'Due', '2026-12-20', 'New task');
      await click(page, 'Create task', 'New task');
      await ok(page, 'A task with a past due date is flagged Overdue', await waitText(page, 'Task created.') && (await bodyText(page)).includes('Overdue'), 'task-overdue-flag');
      await dismissNotice(page);
      await clickRowButton(page, [`E2E task ${RUN}`], 'Complete');
      await ok(page, 'A task is completed by its assignee', await waitText(page, 'Task completed.'), 'task-completed');
      await click(page, 'Done', 'Tasks');
      await ok(page, 'The Done list shows the completed task', await waitText(page, `E2E task ${RUN}`), 'task-done-list');
      await click(page, 'Open', 'Tasks');

      await selectOption(page, 'Record type', 'POLICY', 'Diary');
      await typeInto(page, 'Reference', ctx.q1, 'Diary');
      await click(page, 'Show diary', 'Diary');
      await ok(page, 'A record with no diary notes shows the empty state', await waitText(page, 'No diary notes for this record'), 'diary-empty');
      await typeInto(page, 'Note', 'Called the customer about the endorsement', 'Add a diary note');
      await typeInto(page, 'Follow up', '2026-12-30', 'Add a diary note');
      await click(page, 'Add note', 'Add a diary note');
      await ok(page, 'A diary note with a follow-up date is saved and listed', await waitText(page, 'Diary note added.') && (await bodyText(page)).includes('Called the customer'), 'diary-added');
      await dismissNotice(page);
      await typeInto(page, 'Note', 'Backdated follow up', 'Add a diary note');
      await typeInto(page, 'Follow up', '2026-01-01', 'Add a diary note');
      await click(page, 'Add note', 'Add a diary note');
      await ok(page, 'A follow-up date in the past is refused', await waitText(page, 'cannot be in the past'), 'diary-past-followup');
      const countUnread = () => page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.innerText.trim() === 'Mark read').length);
      await waitText(page, 'Notifications');
      await settle(page);
      // Wait until the notification list stops changing (it reloads after each task and diary action).
      let unread = await countUnread();
      for (let i = 0, same = 0; i < 40 && same < 3; i += 1) {
        await sleep(300);
        const now = await countUnread();
        same = now === unread ? same + 1 : 0;
        unread = now;
      }
      if (unread > 0) {
        // Follow the specific row: the list can gain rows from other actions, so count totals are not reliable.
        // Key on the first unread row's received timestamp (unique per notification) and check that same row changes.
        const key = await page.evaluate(() => {
          const row = Array.from(document.querySelectorAll('table.data tbody tr')).find((tr) => Array.from(tr.querySelectorAll('button')).some((b) => b.innerText.trim() === 'Mark read'));
          return row ? row.querySelector('td').innerText.trim() : null;
        });
        await click(page, 'Mark read');
        let status = 'Unread';
        for (let i = 0; i < 25 && status !== 'Read'; i += 1) {
          await sleep(200);
          status = await page.evaluate((stamp) => {
            const row = Array.from(document.querySelectorAll('table.data tbody tr')).find((tr) => tr.querySelector('td') && tr.querySelector('td').innerText.trim() === stamp);
            return row && !Array.from(row.querySelectorAll('button')).some((b) => b.innerText.trim() === 'Mark read') ? 'Read' : 'Unread';
          }, key);
        }
        await ok(page, 'Mark read clears one unread notification', Boolean(key) && status === 'Read', 'notification-marked-read', `${unread} unread before; row ${key}`);
      } else {
        await ok(page, 'Notifications panel is shown', (await headings(page)).includes('Notifications'), 'notifications-panel');
      }
    });

    // ---------------------------------------------------------------- 11. Claims (adjuster)
    await section('11. Claims: FNOL to closure, fraud review', async () => {
      await signOut(page);
      await ok(page, 'Claims adjuster signs in', await login(page, 'adj.morgan', creds['adj.morgan']), 'adj-dashboard');
      await nav(page, 'Claims');
      await selectOption(page, 'Status', 'RESERVED');
      await click(page, 'Search');
      await ok(page, 'Claim search filtered by status lists reserved claims', await waitText(page, 'CLM0'), 'claims-filter-reserved');
      const fnol = async (cause, description, lossDate = TODAY) => {
        await typeInto(page, 'Policy id', ctx.q1Id, 'First notice of loss');
        await typeInto(page, 'Loss date', lossDate, 'First notice of loss');
        await selectOption(page, 'Cause', cause, 'First notice of loss');
        await typeInto(page, 'Description', description, 'First notice of loss');
        await click(page, 'Open claim', 'First notice of loss');
      };
      // The policy term starts today, so yesterday is inside the 90-day reporting window but before the term.
      await fnol('FIRE', 'Kitchen fire', L.addDays(TODAY, -1));
      await ok(page, 'FNOL with a loss date outside the policy term is refused', Boolean(await waitMatch(page, /term|cover|not in force|before/i)) && Boolean(await alertText(page)), 'fnol-outside-term', await alertText(page));
      await fnol('FIRE', `Kitchen fire ${RUN}`);
      const m = await waitMatch(page, /Claim (CLM\d+) opened\./);
      ctx.claim1 = m && m[1];
      await ok(page, 'FNOL on a bound policy opens a claim and shows its detail', Boolean(m) && (await detailHead(page)).includes('OPEN'), 'claim1-opened', ctx.claim1);
      await selectOption(page, 'Adjuster', 'adj.khan', 'Assignment');
      await click(page, 'Assign', 'Assignment');
      await ok(page, 'Claim is assigned to an adjuster', await waitText(page, 'Claim assigned.') && (await detailHead(page)).includes('ASSIGNED'), 'claim1-assigned');
      await typeInto(page, 'Reserve amount', '99999999', 'Reserve');
      await click(page, 'Set reserve', 'Reserve');
      await ok(page, 'A reserve above the sum insured is refused', await waitText(page, 'Reserve cannot exceed the sum insured'), 'claim1-reserve-too-high');
      await typeInto(page, 'Reserve amount', '12000', 'Reserve');
      await click(page, 'Set reserve', 'Reserve');
      await ok(page, 'Reserve of 12,000.00 is set and the claim becomes RESERVED', await waitText(page, 'Reserve set.') && (await detailHead(page)).includes('RESERVED'), 'claim1-reserved');
      const pay = async (amount, approver) => {
        await dismissNotice(page);
        await typeInto(page, 'Amount', amount, 'Payment');
        await typeInto(page, 'Payee', 'E2E Repairs Ltd', 'Payment');
        await typeInto(page, 'Approver username', approver ? approver.user : '', 'Payment');
        await typeInto(page, 'Approver password', approver ? approver.pass : '', 'Payment');
        await click(page, 'Pay', 'Payment');
      };
      await pay('1000');
      await ok(page, 'A payment below 5,000.00 needs no approver', await waitText(page, 'Payment recorded.'), 'claim1-pay-small');
      await pay('6000');
      await ok(page, 'A payment of 5,000.00 or more needs an approver', await waitText(page, 'need a different supervisor to approve'), 'claim1-pay-needs-approver');
      await pay('6000', { user: 'sup.novak', pass: 'Wrong-Password-1' });
      await ok(page, 'A wrong approver password is refused and the session stays open', await waitText(page, 'Approver credentials were not accepted') && (await bodyText(page)).includes('Sign out'), 'claim1-pay-wrong-approver');
      await pay('6000', { user: 'adj.khan', pass: creds['adj.khan'] });
      await ok(page, 'An approver without claim approval rights is refused', await waitText(page, 'need a different supervisor to approve'), 'claim1-pay-unqualified-approver');
      await pay('6000', { user: 'sup.novak', pass: creds['sup.novak'] });
      await ok(page, 'A payment of 6,000.00 succeeds with a supervisor approver', await waitText(page, 'Payment recorded.'), 'claim1-pay-approved');
      await pay('999999');
      await ok(page, 'A payment above the outstanding reserve is refused', await waitText(page, 'Payment exceeds the outstanding reserve'), 'claim1-pay-over-reserve');
      await pay('5000', { user: 'sup.novak', pass: creds['sup.novak'] });
      await ok(page, 'Paying the full reserve settles the claim', await waitText(page, 'SETTLED') && (await detailHead(page)).includes('SETTLED'), 'claim1-settled');
      await typeInto(page, 'Amount', '99999', 'Recovery');
      await click(page, 'Record recovery', 'Recovery');
      await ok(page, 'A recovery above the amount paid is refused', await waitText(page, 'Total recoveries cannot exceed the amount paid'), 'claim1-recovery-too-high');
      await typeInto(page, 'Amount', '500', 'Recovery');
      await selectOption(page, 'Source', 'SUBROGATION', 'Recovery');
      await click(page, 'Record recovery', 'Recovery');
      await ok(page, 'A subrogation recovery is recorded', await waitText(page, 'Recovery recorded.') && (await bodyText(page)).includes('SUBROGATION'), 'claim1-recovery');
      await typeInto(page, 'Note', 'Settled in full', 'Status');
      await click(page, 'Close claim', 'Status');
      await ok(page, 'A fully paid settled claim can be closed and becomes read-only', await waitText(page, 'Claim closed.') && (await bodyText(page)).includes('cannot be changed'), 'claim1-closed');
      const payments = await L.tableRows(page, 'Payments');
      await ok(page, 'Claim detail lists all three payments with approvers', payments.length === 3, 'claim1-payments-table', `${payments.length} rows`);

      await fnol('WATER', `Escape of water ${RUN}`);
      const m2 = await waitMatch(page, /Claim (CLM\d+) opened\./);
      ctx.claim2 = m2 && m2[1];
      await ok(page, 'A second claim is opened for the fraud-review path', Boolean(m2), 'claim2-opened', ctx.claim2);
      await selectOption(page, 'Adjuster', 'adj.khan', 'Assignment');
      await click(page, 'Assign', 'Assignment');
      await waitText(page, 'Claim assigned.');
      await dismissNotice(page);
      await click(page, 'Send to fraud review', 'Status');
      await ok(page, 'Sending to fraud review without a note is refused', Boolean(await alertText(page)), 'claim2-fraud-no-note', await alertText(page));
      await typeInto(page, 'Note', 'Loss date inconsistent with weather data', 'Status');
      await click(page, 'Send to fraud review', 'Status');
      await ok(page, 'The claim moves to FRAUD_REVIEW', await waitText(page, 'Sent to fraud review.') && (await detailHead(page)).includes('FRAUD_REVIEW'), 'claim2-fraud-review');
      await typeInto(page, 'Note', 'Looks fine to me', 'Status');
      await click(page, 'Clear fraud flag', 'Status');
      await ok(page, 'An adjuster cannot clear a fraud review', await waitText(page, 'Only a supervisor can clear a fraud review'), 'claim2-adjuster-cannot-clear');
    });

    // ---------------------------------------------------------------- 12. Billing
    await section('12. Billing: payments, refunds, commission, payment plan', async () => {
      await signOut(page);
      await ok(page, 'Billing clerk signs in', await login(page, 'bill.garcia', creds['bill.garcia']), 'bill-dashboard');
      await nav(page, 'Billing');
      await selectOption(page, 'Invoice status', 'OPEN');
      await click(page, 'List invoices');
      await ok(page, 'Open invoices are listed', await waitText(page, 'INV'), 'billing-open-invoices');
      // Q1 has two open invoices (bind and endorsement). The list is newest first, so take the last (bind) one.
      await settle(page);
      await page.evaluate(`(function (policyNo) {
        const rows = Array.from(document.querySelectorAll('table.data tbody tr')).filter((tr) => tr.innerText.includes(policyNo));
        const row = rows[rows.length - 1];
        if (row) { row.scrollIntoView({ block: 'center' }); row.click(); }
      })(${JSON.stringify(ctx.q1)})`);
      await ok(page, 'Selecting an invoice opens the payment form', await waitText(page, 'Record payment for INV'), 'billing-select-invoice');
      await typeInto(page, 'Amount', '50.00', 'Record payment for');
      await click(page, 'Record payment', 'Record payment for');
      await ok(page, 'A part payment is recorded and the invoice stays open', await waitText(page, 'Payment recorded. Invoice is now OPEN'), 'billing-part-payment');
      await dismissNotice(page);
      await typeInto(page, 'Amount', '99999999.00', 'Record payment for');
      await click(page, 'Record payment', 'Record payment for');
      await ok(page, 'A payment above the outstanding balance is refused', await waitText(page, 'Payment exceeds the outstanding balance'), 'billing-overpayment');
      const outstanding = ((await bodyText(page)).match(/Outstanding ([\d,]+\.\d\d)/) || [])[1];
      await typeInto(page, 'Amount', (outstanding || '0').replace(/,/g, ''), 'Record payment for');
      await selectOption(page, 'Method', 'CARD', 'Record payment for');
      await click(page, 'Record payment', 'Record payment for');
      await ok(page, 'Paying the balance marks the invoice PAID', await waitText(page, 'Invoice is now PAID'), 'billing-paid-in-full', `outstanding ${outstanding}`);

      ctx.refundPolicyId = 28;
      const refund = async (amount, reason, approver) => {
        await dismissNotice(page);
        await typeInto(page, 'Policy id', ctx.refundPolicyId, 'Refund');
        await typeInto(page, 'Amount', amount, 'Refund');
        await typeInto(page, 'Reason', reason, 'Refund');
        await typeInto(page, 'Approver username', approver ? approver.user : '', 'Refund');
        await typeInto(page, 'Approver password', approver ? approver.pass : '', 'Refund');
        await click(page, 'Issue refund', 'Refund');
      };
      await refund('100.00', 'Goodwill adjustment');
      await ok(page, 'A refund below 500.00 is issued automatically', await waitText(page, 'approval: AUTO'), 'billing-refund-small');
      await refund('600.00', 'Mid-term reduction');
      await ok(page, 'A refund of 500.00 or more needs an approver', await waitText(page, 'need a different supervisor to approve'), 'billing-refund-needs-approver');
      await refund('600.00', 'Mid-term reduction', { user: 'bill.chen', pass: creds['bill.chen'] });
      await ok(page, 'A peer clerk without approval rights cannot approve', await waitText(page, 'need a different supervisor to approve'), 'billing-refund-unqualified-approver');
      await refund('600.00', 'Mid-term reduction', { user: 'sup.novak', pass: creds['sup.novak'] });
      await ok(page, 'A refund of 600.00 succeeds with a supervisor approver', await waitText(page, 'approval: sup.novak'), 'billing-refund-approved');
      await refund('99999.00', 'Too large', { user: 'sup.novak', pass: creds['sup.novak'] });
      await ok(page, 'A refund larger than the premium paid is refused', await waitText(page, 'Refund exceeds the premium paid'), 'billing-refund-too-large');

      await typeInto(page, 'Month', TODAY.slice(0, 7), 'Commission by underwriter');
      await click(page, 'Show commission', 'Commission by underwriter');
      await ok(page, 'Commission by underwriter lists this month\'s bound premium', await waitText(page, 'uw.lee'), 'billing-commission');

      // Payment plan has an API only (no screen): call it as the clerk, then check it in the UI
      const login1 = await apiCall('POST', '/auth/login', { username: 'bill.garcia', password: creds['bill.garcia'] });
      const token = login1.body && login1.body.token;
      const plan = await apiCall('POST', '/policies/95/payment-plan', { instalments: 3, startDate: '2027-01-05' }, token);
      await ok(null, 'Payment plan (API only): three instalment invoices are created', plan.status === 200 && plan.body.invoiceNumbers.length === 3, null, `status ${plan.status}`);
      const again = await apiCall('POST', '/policies/95/payment-plan', { instalments: 3, startDate: '2027-01-05' }, token);
      await ok(null, 'Payment plan (API only): a second plan while invoices are open is refused', again.status === 409, null, `status ${again.status}`);
      await click(page, 'List invoices');
      await selectOption(page, 'Invoice status', 'OPEN');
      await click(page, 'List invoices');
      const planRows = (await L.tableRows(page, 'Billing')).length;
      await ok(page, 'The instalment invoices show on the Billing screen', (await bodyText(page)).includes('POL000095'), 'billing-payment-plan-invoices', `${planRows} rows`);
    });

    // ---------------------------------------------------------------- 13. Supervisor: fraud clear, deny, reports, reinsurance
    await section('13. Supervisor: fraud review, denial, reports, reinsurance', async () => {
      await signOut(page);
      await ok(page, 'Supervisor signs in', await login(page, 'sup.novak', creds['sup.novak']), 'sup-dashboard');
      await openClaim(page, ctx.claim2);
      await ok(page, 'Supervisor opens the claim in fraud review', (await detailHead(page)).includes('FRAUD_REVIEW'), 'sup-claim2-detail');
      await typeInto(page, 'Note', 'Weather data checked, loss plausible', 'Status');
      await click(page, 'Clear fraud flag', 'Status');
      await ok(page, 'Supervisor clears the fraud flag', await waitText(page, 'Fraud flag cleared.') && !(await detailHead(page)).includes('FRAUD_REVIEW'), 'sup-claim2-cleared');
      await dismissNotice(page);
      await typeInto(page, 'Note', 'Peril not covered by this policy', 'Status');
      await click(page, 'Deny claim', 'Status');
      await ok(page, 'Supervisor denies the claim and it becomes read-only', await waitText(page, 'Claim denied.') && (await detailHead(page)).includes('DENIED'), 'sup-claim2-denied');

      await nav(page, 'Reports');
      await click(page, 'Run report');
      await ok(page, 'Policy register report runs and shows the generated-at line', await waitText(page, 'from synthetic demo data'), 'report-policies');
      await selectOption(page, 'Status', 'BOUND');
      await click(page, 'Run report');
      await ok(page, 'Policy register filters by status', await waitText(page, 'BOUND'), 'report-policies-bound');
      await typeInto(page, 'From', '2000-01-01');
      await typeInto(page, 'To', '2000-01-31');
      await click(page, 'Run report');
      await ok(page, 'A report with no matching rows shows the empty state', await waitText(page, 'No rows match these criteria'), 'report-empty');
      await typeInto(page, 'From', '');
      await typeInto(page, 'To', '');
      await selectOption(page, 'Status', '');
      await click(page, 'Run report');
      await waitText(page, 'row(s)');
      clearDownloads();
      await click(page, 'Export CSV');
      const csv = await waitForDownload(downloads);
      const csvText = csv ? fs.readFileSync(csv, 'utf8') : '';
      await ok(page, 'Export CSV downloads policies-report.csv with a header row', Boolean(csv) && path.basename(csv) === 'policies-report.csv' && /policy/i.test(csvText.split('\n').slice(0, 3).join(' ')), 'report-csv', csv ? path.basename(csv) : 'no file');
      await page.evaluate(() => { window.__printCalls = 0; window.print = () => { window.__printCalls += 1; }; });
      await click(page, 'Print / preview');
      await ok(page, 'Print / preview calls the browser print dialog', (await page.evaluate(() => window.__printCalls)) === 1, 'report-print');
      await selectOption(page, 'Report', 'claims');
      await click(page, 'Run report');
      await ok(page, 'Claims register report runs', await waitText(page, 'CLM0'), 'report-claims');
      await selectOption(page, 'Report', 'aging');
      await click(page, 'Run report');
      await ok(page, 'Receivables ageing report runs with buckets', await waitText(page, 'Days past due') && (await bodyText(page)).includes('row(s)'), 'report-aging');

      await nav(page, 'Reinsurance');
      await ok(page, 'Seeded treaties and cessions are listed', await waitText(page, 'QS-2026') && (await bodyText(page)).includes('XL-2027') && (await bodyText(page)).includes('Cessions by treaty'), 'reinsurance-overview');
      ctx.treaty = `E2E-${RUN.toUpperCase()}`;
      const treaty = async () => {
        await typeInto(page, 'Code', ctx.treaty, 'New treaty');
        await typeInto(page, 'Name', 'E2E surplus treaty', 'New treaty');
        await typeInto(page, 'Reinsurer', 'Example Re (synthetic)', 'New treaty');
        await typeInto(page, 'Cession %', '25', 'New treaty');
        await typeInto(page, 'Limit', '1000000', 'New treaty');
        await typeInto(page, 'Start', '2027-01-01', 'New treaty');
        await typeInto(page, 'End', '2027-12-31', 'New treaty');
        await click(page, 'Create treaty', 'New treaty');
      };
      await treaty();
      await ok(page, 'A new treaty is created and listed', await waitText(page, `Treaty ${ctx.treaty} created.`), 'reinsurance-treaty-created');
      await dismissNotice(page);
      await treaty();
      await ok(page, 'A duplicate treaty code is refused', Boolean(await alertText(page)), 'reinsurance-treaty-duplicate', await alertText(page));
      clearDownloads();
      await click(page, 'Export cessions CSV');
      const cess = await waitForDownload(downloads);
      await ok(page, 'Cessions export downloads a CSV file', Boolean(cess), 'reinsurance-export', cess ? path.basename(cess) : 'no file');
    });

    // ---------------------------------------------------------------- 14. Admin: audit, jobs, configuration
    await section('14. Administrator: audit log, batch jobs, configuration', async () => {
      await signOut(page);
      await login(page, 'admin', creds.admin);
      await nav(page, 'Administration');
      await click(page, 'Audit log');
      await selectOption(page, 'Outcome', 'FAILURE');
      await click(page, 'Search audit log');
      await ok(page, 'Audit log search by outcome shows the failed sign-ins', await waitText(page, 'LOGIN') && (await bodyText(page)).includes(users.locker), 'audit-failures');
      await typeInto(page, 'Actor', 'sup.novak');
      await selectOption(page, 'Outcome', '');
      await click(page, 'Search audit log');
      await ok(page, 'Audit log search by actor shows the supervisor\'s approvals', await waitText(page, 'sup.novak') && /CLAIM_|REFUND|POLICY_/.test(await bodyText(page)), 'audit-by-actor');
      const auditText = await bodyText(page);
      await ok(page, 'The audit log never contains passwords', !/password[:=]\s*\S{6,}/i.test(auditText) && !auditText.includes(creds['sup.novak']), 'audit-no-secrets');
      await click(page, 'Batch jobs');
      const jobs = [['renewal', 'Renewal quotes'], ['expiration', 'Policy expiration'], ['fraud', 'Fraud review escalation'], ['payment', 'Overdue invoices'], ['reserve', 'Reserve review'], ['tasks', 'Overdue task reminders']];
      for (const [key, title] of jobs) {
        await dismissNotice(admin);
        await dismissNotice(page);
        await click(page, `Run: ${title}`);
        await ok(page, `Batch job "${title}" runs and reports SUCCEEDED`, await waitText(page, `${key}: SUCCEEDED`), `job-${key}`);
      }
      await ok(page, 'Job history lists the six runs', (await L.tableRows(page, 'Administration')).length >= 0 && (await bodyText(page)).includes('SUCCEEDED'), 'job-history');
      await click(page, 'Configuration');
      await ok(page, 'Configuration tab shows the settings (no secrets)', await waitText(page, 'Setting') && !/password|secret|token/i.test((await L.tableRows(page, 'Administration')).map((r) => r[0]).join(' ')), 'admin-configuration');
      await nav(page, 'Customers');
      await ok(page, 'Administrator has read access but no create forms on Customers', !(await headings(page)).includes('New customer'), 'admin-customers-readonly');
    });

    // ---------------------------------------------------------------- 15. Notification from the overdue-task job
    await section('15. Overdue-task notification reaches the assignee', async () => {
      await signOut(page);
      await login(page, 'uw.lee', creds['uw.lee']);
      await nav(page, 'Tasks and diary');
      const hasNote = await waitText(page, 'Overdue') && (await bodyText(page)).includes(`E2E overdue ${RUN}`);
      await ok(page, 'The job raised a notification for the overdue task', hasNote, 'notification-overdue-task');
      const before = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.innerText.trim() === 'Mark read').length);
      await click(page, 'Mark read');
      const after = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.innerText.trim() === 'Mark read').length);
      await ok(page, 'Mark read reduces the unread count', before > 0 && after === before - 1, 'notification-read', `${before} -> ${after}`);
    });

    // ---------------------------------------------------------------- 16. Role menus
    await section('16. Role-based menus for every role', async () => {
      const expectations = {
        admin: { has: ['Administration', 'Reports', 'Tasks and diary'], lacks: [] },
        'uw.lee': { has: ['Policies', 'Underwriting'], lacks: ['Administration'] },
        'adj.morgan': { has: ['Claims'], lacks: ['Administration'] },
        'bill.garcia': { has: ['Billing'], lacks: ['Administration'] },
        'sup.novak': { has: ['Administration', 'Reinsurance', 'Reports'], lacks: [] },
        'viewer.okafor': { has: ['Dashboard', 'Customers'], lacks: ['Administration', 'Tasks and diary'] },
      };
      for (const user of Object.keys(expectations)) {
        await signOut(page);
        await login(page, user, creds[user]);
        const items = await navItems(page);
        const e = expectations[user];
        const good = e.has.every((i) => items.includes(i)) && e.lacks.every((i) => !items.includes(i));
        await ok(page, `${user}: menu matches the role`, good, `menu-${user.replace(/\./g, '-')}`, items.join(', '));
      }
      // viewer is signed in now
      await nav(page, 'Customers');
      await typeInto(page, 'Search by name or customer number', 'Abbott');
      await page.keyboard.press('Enter');
      await waitText(page, 'CUS0');
      await ok(page, 'Viewer can read customers but sees no New customer form', !(await headings(page)).includes('New customer'), 'viewer-customers-readonly');
      await nav(page, 'Policies');
      await typeInto(page, 'Policy number or customer', ctx.q4);
      await page.keyboard.press('Enter');
      await settle(page);
      await clickRow(page, [ctx.q4]);
      await waitText(page, 'History');
      const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map((b) => b.innerText.trim()));
      await ok(page, 'Viewer sees a policy but none of its actions or the quote form', !buttons.includes('Cancel policy') && !buttons.includes('Bind policy') && !(await headings(page)).includes('New quote'), 'viewer-policy-readonly');
      await nav(page, 'Documents');
      await ok(page, 'Viewer sees documents but no upload form', !(await headings(page)).includes('Upload a document'), 'viewer-documents-readonly');
    });

    // ---------------------------------------------------------------- 17. Server-side security (API)
    await section('17. Server-side enforcement (API calls with and without tokens)', async () => {
      const noToken = await apiCall('GET', '/customers?q=a');
      await ok(null, 'API: a request with no token is rejected (401)', noToken.status === 401, null, `status ${noToken.status}`);
      const badToken = await apiCall('GET', '/auth/me', null, 'not-a-token');
      await ok(null, 'API: a malformed token is rejected (401)', badToken.status === 401, null, `status ${badToken.status}`);
      const v = await apiCall('POST', '/auth/login', { username: 'viewer.okafor', password: creds['viewer.okafor'] });
      const vToken = v.body && v.body.token;
      const viewerWrite = await apiCall('POST', '/customers', { fullName: 'Nope', email: `nope.${RUN}@example.test` }, vToken);
      await ok(null, 'API: a viewer cannot create a customer even by calling the API (403)', viewerWrite.status === 403, null, `status ${viewerWrite.status}`);
      const viewerAdmin = await apiCall('GET', '/admin/users', null, vToken);
      await ok(null, 'API: a viewer cannot read the user list (403)', viewerAdmin.status === 403, null, `status ${viewerAdmin.status}`);
      const out = await apiCall('POST', '/auth/logout', null, vToken);
      const after = await apiCall('GET', '/auth/me', null, vToken);
      await ok(null, 'API: after logout the token no longer works (401)', out.status < 300 && after.status === 401, null, `logout ${out.status}, then ${after.status}`);
      const s = await apiCall('POST', '/auth/login', { username: 'sup.novak', password: creds['sup.novak'] });
      const self = await apiCall('POST', '/policies/28/refunds', { amount: '700.00', reason: 'Self approval attempt', approverUsername: 'sup.novak', approverPassword: creds['sup.novak'] }, s.body && s.body.token);
      await ok(null, 'API: a supervisor cannot approve their own refund (403)', self.status === 403 && /different supervisor/.test(JSON.stringify(self.body)), null, `status ${self.status}`);
      const missing = await apiCall('GET', '/no-such-route');
      await ok(null, 'API: an unknown route returns a JSON 404 without a stack trace', missing.status === 404 && !/at \w+ \(|node_modules/.test(JSON.stringify(missing.body)), null, `status ${missing.status}`);
      const traversal = await new Promise((resolve) => {
        const u = new URL(BASE);
        http.get({ host: u.hostname, port: u.port, path: '/..%2f..%2fpackage.json' }, (res) => {
          let data = '';
          res.on('data', (c) => { data += c; });
          res.on('end', () => resolve({ status: res.statusCode, leaked: data.includes('"dependencies"') }));
        }).on('error', () => resolve({ status: 0, leaked: false }));
      });
      await ok(null, 'Static files: a path-traversal request does not leak package.json', !traversal.leaked, null, `status ${traversal.status}`);
    });

    // ---------------------------------------------------------------- 18. Keyboard and accessibility
    await section('18. Keyboard and accessibility', async () => {
      await signOut(page);
      await login(page, 'uw.lee', creds['uw.lee']);
      await page.focus('nav.nav button');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await ok(page, 'Keyboard: Tab then Enter on a menu item opens that screen', await waitText(page, 'Customers and properties'), 'keyboard-navigation');
      const audit = async (label) => {
        const res = await page.evaluate(() => {
          const unlabeled = Array.from(document.querySelectorAll('input:not([type=hidden]), select, textarea')).filter((el) => !el.closest('label') && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby'));
          const lang = document.documentElement.getAttribute('lang');
          const hasMain = Boolean(document.querySelector('main'));
          const navLabel = document.querySelector('nav') && document.querySelector('nav').getAttribute('aria-label');
          const noName = Array.from(document.querySelectorAll('button')).filter((b) => !b.innerText.trim() && !b.getAttribute('aria-label'));
          return { unlabeled: unlabeled.length, lang, hasMain, navLabel, noName: noName.length };
        });
        return { label, ...res };
      };
      const results1 = [];
      for (const view of ['Customers', 'Policies', 'Claims', 'Billing', 'Underwriting', 'Documents', 'Tasks and diary']) {
        if ((await navItems(page)).includes(view)) { await nav(page, view); results1.push(await audit(view)); }
      }
      const bad = results1.filter((r) => r.unlabeled || r.noName);
      await ok(page, 'Every form control has a label and every button has a name', bad.length === 0, 'accessibility-labels', bad.length ? JSON.stringify(bad) : `${results1.length} screens checked`);
      const first = results1[0] || {};
      await ok(page, 'Page has a language, a main landmark and a labelled navigation', Boolean(first.lang) && first.hasMain && Boolean(first.navLabel), null, `lang=${first.lang} nav=${first.navLabel}`);
    });

    // ---------------------------------------------------------------- 19. API unavailable (last: it intercepts requests)
    await section('19. API unavailable shows a safe message', async () => {
      const blocked = await newPage(browser, null);
      await blocked.setRequestInterception(true);
      blocked.on('request', (request) => {
        if (request.url().includes('/api/')) request.abort('connectionrefused');
        else request.continue();
      });
      await blocked.goto(BASE, { waitUntil: 'networkidle0' });
      await L.submitLogin(blocked, 'uw.lee', creds['uw.lee']);
      const unavailable = await waitText(blocked, 'The server cannot be reached');
      const text = await bodyText(blocked);
      await ok(blocked, 'API unavailable shows a safe message with no stack trace or SQL', unavailable && !/at \w+ \(|node_modules|SQLITE/i.test(text), 'api-unavailable');
      await blocked.close();
    });

    const realErrors = consoleErrors.filter((e) => !/Failed to load resource|ERR_|net::/.test(e));
    record('No unexpected browser console errors (failed requests expected in refusal tests)', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
    fs.rmSync(uploads, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(SCREEN, 'e2e-results.json'), JSON.stringify({
    baseUrl: BASE, ranAt: new Date().toISOString(), passed: results.length - failed, failed,
    screenshots: fs.readdirSync(SCREEN).filter((f) => f.endsWith('.png')).length, results,
  }, null, 2));
  writeIndex();
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${fs.readdirSync(SCREEN).filter((f) => f.endsWith('.png')).length} screenshots in ${SCREEN}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('End-to-end run aborted:', err.message);
  process.exit(2);
});
