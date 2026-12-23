# Limitations

## Scope and size

- **Size.** Measured 9,920 code lines of application plus test code, inside the 8,500 to 11,500 reference range. See [status.md](status.md#measurements). A line count says nothing about completeness.
- **Scope gaps.** Agent-level commission accounting (a flat-rate commission report by underwriter exists); claim-level reinsurance recoveries; self-service "forgot password" (an administrator reset exists); real e-mail, post or e-signature (letters are a labelled local simulation that only changes a status). Documents, correspondence, tasks, diaries, notifications, treaties and cessions, moratoriums, rating-factor maintenance and report print are implemented; print is checked by reading only.
- **Single-page app, not a thick client.** The requested architecture was a browser SPA with a Node API, agreed with the user. No native desktop UI was built.
- **No historical environment was tested.** The stack is 2015 to 2020 in version, but it runs on Windows 11 only.

## Platform and dependencies

- **Node.js 14 is end of life** (2023-04-30). It receives no security fixes. It is used here only to match the era profile. Do not expose this app beyond loopback.
- **npm audit.** Installing the pinned dependency set reports about 176 advisories (from the `npm install` output; not re-audited). These come from the 2020-era packages and are not fixed by upgrades within the pinned versions.
- **sqlite3 5.0.0** is a fallback. better-sqlite3 has no suitable Windows prebuilt here, and no C++ compiler is installed.
- **Jest 26** is old; it cannot be upgraded past Node 14 support.
- **Web search unavailable.** Research used direct fetches; see [research-log.md](research-log.md).

## Security (non-production)

- **Direct database access bypasses every application check.** Anyone who can write `data/demo.sqlite` can change any record, including approvals and audit rows. The file is not encrypted or signed.
- **Session tokens are in memory** on the client and hashed on the server. There is no HTTPS: the app is loopback-only and must not be exposed.
- **Demo passwords** are generated at seed time and stored in a git-ignored file in plain text, so the file must be protected locally.
- **Lockout and session limits** are per account and in-process; they are not distributed.
- **Approval is two-person by check, not by workflow.** The approver's password is verified once, at the time of the action.

## Data and concurrency

- **Partial-failure window.** Multi-record changes are transactional inside SQLite, so the window is closed for the database. Batch jobs run in the API process; a crash mid-job leaves a `job_runs` row without a completed status until the next run.
- **Concurrency testing is limited** to in-process tests. There is no load test.
- **One earlier full test run is not proven explained.** A run that reported 39 failures was not root-caused when it happened. A probable cause was later found (a Jest per-project `testTimeout` that Jest 26 ignores, so the 5-second default applied to suites that seed scrypt-hashed users) and fixed, but the original log was not kept. See [status.md](status.md#known-issues).
- **Rating factors are data, but their structure is fixed.** The ten factor rows can be edited by `rating.manage` users and are read by the rating engine; new factor types or new rating formulas need code.

## Testing gaps

- Historical operating systems and workstations: **not tested**.
- The CSV download was not inspected in the browser.
- Backup and restore are documented but not exercised as a test.
- The job scheduler timer, the print path and an in-place upgrade of an older demo database are untested.
- **Existing demo databases need a reset** to gain the new tables and permissions (the permission table is stored in the database).
- **Seed dates versus the real clock.** Seeded tasks are dated around 2026-12-22; the running server uses the real clock, so some may show as overdue.
- Clean-checkout install not yet run end to end.

## Measurement

- The LOC counter is a **line-level heuristic**. It treats `//`, `--` and block comments line by line and does not parse strings, so a comment marker inside a string literal would be miscounted. Application and test counts are reported separately.
