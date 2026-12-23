# Status

Synthetic-data training system. Not for production use. Each claim below is labelled with one of three states:

- **Verified by execution**: run on this machine, with the result recorded.
- **Statically checked**: read or analysed, not run.
- **Not run**: written but not executed, or not attempted.

## What has and has not been run

**Verified by execution (this machine, Windows 11 Enterprise 10.0.26200, Node 14.15.1):**

- `npm test`: 18 suites, 274 tests, all passing (200 server, 74 client), re-run after the final client edit. Recorded output: `Tests: 274 passed, 274 total`.
- End-to-end browser run (`tests/e2e/full-e2e.js`) against the rebuilt client and a freshly reset and reseeded demo database on `http://127.0.0.1:3100`, run 2026-12-22T09:26 UTC on the final code: **182 passed, 0 failed**, with 175 screenshots in `screen/` (index in `screen/index.md`, machine-readable results in `screen/e2e-results.json`). The run covers 19 sections: sign-in and sessions, admin user management, lockout and forced password change, customers and properties, quotes, referral, bind, endorsement, cancellation and reinstatement, moratoriums and rating factors, renewal, documents and letters, tasks and diaries, claims through to closure with fraud review, billing with refunds and approvals, the payment plan (API only), supervisor reports and treaties, administration and audit, role menus for all six roles, server-side authorization checks, keyboard and label checks, and the safe message when the API is unavailable. The browser was Edge 159 started by hand with `--headless=new --remote-debugging-port` and attached by the script (`E2E_CDP`), because puppeteer-core 5.5 could not launch it itself. Earlier acceptance (`tests/e2e/acceptance.js`, 42 passed, 14 screenshots) remains in `docs/evidence/`.
- Two defects were found by the first full runs and fixed: the username `pattern` attribute in `AdminView.js` used a character class Edge 159 rejects (it produced a console error and disabled the form check), and the script had timing and expectation errors that are now corrected.
- `npm run build` (webpack 4 production build): exit 0, re-run after the final client edit.
- Database reset (typed phrase), init and seed, then counts. Seed produced the volumes listed under *Seed data* below.
- `scripts/start-demo.ps1` started the API on loopback, returned health 200, and refused a busy port without touching the process using it.
- `scripts/stop-demo.ps1` stopped only the process it had recorded.
- `scripts/env-check.ps1` reports all checks OK with `NODE_HOME` set to the portable Node 14 folder.
- `scripts/loc.js`: measured the figures below after the last code edit.

Exercised by Jest tests in this revision: moratorium block, lift and validation; rating-factor edit and restore; referral queue; treaties and cession arithmetic; document upload, size limit, file-signature check, tamper detection and authorization; letter draft and simulated send; tasks, diary and notification ownership; the six batch jobs and their notifications; policy cancellation, refund approval and reinstatement; the administrator password reset.

**Statically checked (read or analysed, not run):**

- The schema's CHECK and FOREIGN KEY constraints were checked by reading `server/db/schema.sql`. Integration tests exercise them.
- The role-to-permission table in `server/security/permissions.js` was checked against the API route guards by reading.
- The LOC comment policy is a line-level heuristic, not a parser (see *Measurements*).
- The job scheduler timer (`startScheduler`) has code and no test; tests call `run` and `runAll` directly, and the test server starts with `jobsEnabled: false`.
- The report print stylesheet (`@media print` in `client/src/styles/app.css`) and the Print / preview button (`window.print()`), by reading only. No test touches them.

**Not run:**

- Any historical operating system, Windows XP/7 era, or any era-specific workstation. Testing was on Windows 11 only.
- A clean-machine install from `npm ci` on a fresh checkout. Dependencies were installed earlier in this workspace; the clean-setup validation is listed under *Remaining work*.
- The CSV download content was not checked in the browser, and the browser print dialog was never opened.
- Backup and restore, which are documented as a manual file copy and were not exercised.
- Behaviour under concurrent load beyond the in-process concurrency tests.
- An in-place upgrade of an existing demo database from the earlier schema. The reset, init and seed path was run; an upgrade was not.

## Measurements

Measured with `node scripts/loc.js --json` after the last code edit (`docs/evidence/loc.json`). Figures are nonblank, non-comment-only lines (code), with physical lines beside them. `screen/` (generated run output) is excluded like `docs/`.

| Category | Files | Code lines | Physical lines |
| --- | ---: | ---: | ---: |
| Application (`server/`, `client/src/`, `scripts/`) | 61 | 5,995 | 6,909 |
| Tests (`tests/server/`, `tests/client/`, `tests/e2e/`) | 22 | 3,925 | 4,472 |
| **Application + tests** | **83** | **9,920** | **11,381** |
| Design (`client/index.html`, `client/src/styles/`) | 2 | 82 | 82 |
| SQL (`server/db/schema.sql`) | 1 | 297 | 343 |
| Config (`package.json`, webpack, Jest, Babel, `.env.example`, `.gitignore`, PowerShell scripts) | 9 | 198 | 228 |

`package-lock.json` and `.claude/` are excluded as generated or tool-local files.

**Against the target:** the reference target is 8,500 to 11,500 code lines for application plus test code. The measured **9,920 is inside the range**, 1,420 lines above the floor. The earlier version of this project measured 6,094 and said so; the difference is the added scope listed below. A line count is not a completeness claim: see *Missing scope* for what is still absent.

## Seed data

Measured by `npm run db:seed` then `npm run db:counts` on a freshly reset database (27 tables in the schema):

| Table | Rows | Table | Rows |
| --- | ---: | --- | ---: |
| users | 10 | moratoriums | 3 |
| customers | 100 | rating_factors | 10 |
| properties | 150 | treaties | 2 |
| policies | 150 | documents | 6 |
| invoices | 130 | correspondence_templates | 4 |
| payments | 113 | correspondence | 4 |
| refunds | 10 | tasks | 8 |
| claims | 60 | diary_entries | 6 |
| claim_payments | 24 | notifications | 10 |
| claim_recoveries | 0 | audit_log | 1 |
| claim_activity | 111 | | |

The seed meets the minimums (100 customers, 150 policies, 10 users, 500+ operational records). The seed creates no recoveries. The seed clock is 2026-12-22 (generator seed 20261222); the running server uses the real clock, so seeded task due dates may show as overdue.

## Added in this revision

- **Underwriting:** moratoriums by postcode prefix and flood zone (a matching quote is refused with 422 `MORATORIUM`), an editable rating-factor table that the rating engine reads, and a referral queue with approve and decline.
- **Reinsurance:** quota-share and excess-of-loss treaties, and a cession report with CSV export. Cessions are computed from policy premium and sum insured.
- **Documents and correspondence:** upload with a 2 MiB limit, name and file-signature checks and a SHA-256 digest re-checked on download; four letter templates, draft and a simulated send (no e-mail or post leaves the system).
- **Tasks, diaries and notifications:** assigned tasks with an overdue flag, diary notes with follow-up dates, per-user notifications.
- **Batch jobs:** a sixth job (`tasks`, overdue-task reminders). The fraud and reserve jobs now also notify supervisors and the assigned adjuster. Each is limited to one notification per record per day.
- **Reports:** a Print / preview button and print stylesheet (statically checked only; see above).
- **Routes and permissions:** new routes under `/api/underwriting`, `/api/reinsurance`, `/api/documents`, `/api/correspondence` and `/api/workflow`; new permissions `underwriting.read`, `moratorium.manage`, `rating.manage`, `reinsurance.read`, `treaty.manage`, `document.read`, `document.write`, `correspondence.write` and `workflow.use`, assigned per role in `server/security/permissions.js`.

**Correction to earlier versions of these pages:** they listed user password reset as missing. The administrator reset (`POST /api/admin/users/:id/reset-password`, with a Reset password button in the Admin screen) was already implemented and is now tested. What does not exist is self-service "forgot password", which needs an e-mail or identity channel that this local system does not have.

## Known issues

- **Earlier unexplained test failures: probable cause found, not proven.** An earlier full `jest` run reported 39 failing server tests and a "worker process has failed to exit gracefully" warning, and it was not root-caused at the time. While adding suites in this revision, running 14 server suites at once reproduced the same family of symptoms: suites failing in `beforeAll` (the shared app was `undefined`, so `app.close` threw) with 5000 ms timeouts, because every suite seeds ten scrypt-hashed users and the 5-second default applied. The cause was that `testTimeout: 60000` sat inside a Jest project entry, where Jest 26 ignores it. It now sits at the top level of `jest.config.js`, and the full suite passed on every run after that change. That is consistent with the earlier failures, but the original 39-failure log was not kept, so it is not proven to be the same event.
- **Premium invoice on bind (fixed earlier).** Binding a policy did not create an invoice. `bind` now writes the premium invoice in the same transaction.
- **Test expectations corrected earlier.** Several Jest expectations were wrong rather than the app (rating example, recovery source codes, administrator cannot create customers, a payment larger than its reserve). Each was fixed in the test.
- **Existing demo databases need a reset.** The permissions table lives in the database, so a database created before this revision lacks the new tables and permissions. See the README.
- **Audit findings.** `npm install` reported about 176 advisories (noted from the install output; not re-run). Node 14 reached end of life on 2023-04-30. See [limitations.md](limitations.md).

## Missing scope

Verified by reading the schema (27 tables) and the services. Still **not implemented**:

- **Agent-level commission accounting.** Commission is a flat rate in basis points on premium, reported by underwriter for a calendar month (`/billing/commission`, verified by the end-to-end run). There is no commission table, agent or payee, or payout.
- **Self-service password reset** ("forgot password"). An administrator reset exists.
- **Real e-mail, post or e-signature.** Letters are drafted and marked sent locally. This is a labelled simulation by design.
- **Claim-level reinsurance recoveries.** A claim's ceded share is not computed.

Implemented: customers and properties; quote, referral, bind, endorse, cancel, reinstate, renew and expire; moratoriums and rating-factor maintenance; FNOL, assign, reserve, pay, recover, deny and settle claims with fraud review; invoices, payments, refunds and payment plans with approval thresholds; treaties and cession reports; documents and letters; tasks, diaries and notifications; policy, claims, billing and aging reports with CSV export; users, administrator password reset, audit search, and six batch jobs (renewal, expiration, fraud, payment, reserve and tasks).

## Remaining work (not yet done)

1. Clean-setup validation: fresh checkout, `npm ci`, build, test, init, seed, start, acceptance, stop. Record each result here.
2. Decide whether to build agent-level commission accounting and claim-level reinsurance recoveries.
3. Test the job scheduler timer, the print path, and the in-place upgrade of an older demo database.
4. The two HTML pages were generated last; re-check their tags and links after any further edit.

## Scope of this status

These results describe the code in this folder on Windows 11 with Node 14.15.1 and Microsoft Edge (headless, puppeteer-core 5.5.0). They do not describe any historical environment.
