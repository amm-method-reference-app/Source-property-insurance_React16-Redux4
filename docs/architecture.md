# Architecture

**Verified by execution:** the layers below are the ones the test suites exercise (server suites call the real `start()` and the HTTP API; client suites mount the real components and reducers). **Statically checked:** the diagram and mapping were checked against the source files named.

## Stack

| Layer | Technology | Version |
| --- | --- | --- |
| Runtime | Node.js | 14.15.1 |
| HTTP API | Express | 4.17.1 |
| Database | SQLite (via sqlite3) | SQLite 3.31.1 with sqlite3 5.0.0 |
| Client | React, react-dom, Redux, react-redux, redux-thunk | 16.14.0, 16.14.0, 4.0.5, 7.2.2, 2.3.0 |
| Build | webpack, webpack-cli, html-webpack-plugin, Babel, babel-loader | 4.44.2, 3.3.12, 4.5.0, 7.12.x, 8.1.0 |
| Tests | Jest, babel-jest, supertest | 26.6.3, 26.6.3, 4.0.2 |
| Browser test | puppeteer-core driving local Microsoft Edge | 5.5.0 |

The client is a single-page app built into `dist/` and served by Express from the same origin as the API. The API lives under `/api`.

## Diagram

```mermaid
flowchart LR
  subgraph Browser
    SPA[React class components<br/>Redux store + thunk]
  end
  subgraph LocalhostServer[Node 14 process, 127.0.0.1]
    HTTP[Express app<br/>server/http/app.js<br/>static dist/ + /api]
    SVC[Services<br/>customers, policies, claims,<br/>billing, reports, auth, audit]
    DOM[Domain rules<br/>money, dates, rating, lifecycle]
    SEC[Security<br/>sessions, scrypt, permissions]
    DB[(SQLite file<br/>data/demo.sqlite)]
    JOBS[Batch jobs<br/>renewal, expiry, fraud,<br/>payment, reserve, tasks]
  end
  SPA -- "fetch /api (JSON, bearer token)" --> HTTP
  HTTP --> SEC
  HTTP --> SVC
  SVC --> DOM
  SVC --> DB
  JOBS --> SVC
  JOBS --> DB
```

## Server layers

- `server/http/app.js`: routes, JSON errors, static files. Each route calls one service method with the signed-in user.
- `server/services/*`: business workflows. Every protected method starts with `assertPermission` (see `server/security/permissions.js`).
- `server/domain/*`: pure rules with no I/O: `money.js` (integer cents, basis points), `dates.js`, `rating.js`, `lifecycle.js` (policy and claim transitions), `validation.js`.
- `server/security/*`: `password.js` (scrypt, per-user 16-byte salt, format `scrypt$N$r$p$salt$hash`), `permissions.js` (six roles; the matrix is loaded into the `role_permissions` table, which is the runtime authority).
- `server/db/*`: `database.js` wraps sqlite3 with a mutex and `transaction(work)` (BEGIN IMMEDIATE, rollback on throw); code inside must use the `tx` handle. `init.js` opens or creates the demo database and refuses non-demo files. `seed.js` loads synthetic data.
- `server/jobs/batch.js`: six jobs (renewal, expiration, fraud, payment, reserve, tasks), each writing a `job_runs` row. The fraud, reserve and tasks jobs also write notifications, at most one per record per day. `createJobRunner` exposes `run`, `runAll` and a timer-based scheduler.
- `server/logging/logger.js`: JSON lines with secrets redacted.

## Transactions and concurrency

- Multi-row changes (for example bind plus its premium invoice, claim payment plus reserve and activity) run inside one `db.transaction`. A throw rolls the whole unit back. `persistence-and-seed.test.js` injects a failure and checks that nothing is partly written.
- The policy and claim updates use a `version` column. A stale write gets `STALE_VERSION` (HTTP 409) instead of overwriting.
- Money is integer cents everywhere. The API accepts decimal strings and converts them through `parseMoneyToCents`.

## Security design (non-production)

- Opaque bearer tokens: 32 random bytes as hex. Only the SHA-256 hash is stored. Idle timeout 30 minutes with a sliding window.
- Five failed sign-ins lock the account for 15 minutes (HTTP 423 `ACCOUNT_LOCKED`).
- Two-person approval: a refund at or above 500.00 and a claim payment at or above 5,000.00 need an approver who is a different user holding `billing.approve` or `claim.approve`. The approver's password is re-checked on the server.
- The demo passwords are generated at seed time, not stored in source.
- The API binds to 127.0.0.1 by default. See [network-matrix.md](network-matrix.md).

## Limits of this design

Application-level checks cannot stop someone with direct write access to the SQLite file. The file is not encrypted. See [limitations.md](limitations.md).
