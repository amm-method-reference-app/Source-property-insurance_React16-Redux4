# Property Insurance Management (demo)

## What has and has not been run

**Verified by execution on this machine:** the full Jest suite (18 suites, 274 tests, all passing after the last code edit), a production client build, the database reset/init/seed path, the API started on loopback, the end-to-end browser run (182 passed, 0 failed, 175 screenshots in [screen/](screen/index.md), run 2026-12-22), and the PowerShell start, stop and environment-check scripts.

**Not run:** any historical operating system or era-specific workstation, a clean-machine install from a fresh checkout, and backup/restore. See [docs/status.md](docs/status.md) for the full record and the known issues, including one test run that is not yet explained.

**Size:** the measured application plus test code is 9,920 code lines, inside the 8,500 to 11,500 reference range. See [docs/status.md](docs/status.md#measurements). Agent-level commission accounting and claim-level reinsurance recoveries are still not built; see [docs/status.md](docs/status.md#missing-scope).

---

A non-production training system: a React 16 class-component single-page app with Redux 4, served by an Express 4 JSON API on loopback, backed by a real SQLite database (sqlite3 5.0.0). It models a property-insurance company: customers and properties, quoting and binding, endorsements, cancellation and reinstatement, underwriting (moratoriums, editable rating factors, referral queue), claims with approval thresholds, billing and refunds, reinsurance treaties and cessions, documents and correspondence, tasks, diaries and notifications, six batch jobs, printable reports and audit.

**Synthetic data only. Do not connect to real systems or use real customer records.**

## Quick start (Windows, PowerShell)

Requires Node.js 14.15.1 (see [docs/install.md](docs/install.md)).

```powershell
npm ci
npm run build
npm run db:init
npm run db:seed
powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -Port 3000
```

Open `http://127.0.0.1:3000`. Sign-in passwords are generated at seed time into `demo-credentials.txt`, which is git-ignored.

**Upgrading an existing demo database:** the role-to-permission table is stored in the database. A database seeded before the underwriting, reinsurance, documents and workflow areas were added does not have their permissions or tables. Reset it (`npm run db:reset`, which asks for the typed phrase `DELETE DEMO DATA`), then run `npm run db:init` and `npm run db:seed` again.

Stop the server you started:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\stop-demo.ps1
```

Run the tests and count lines:

```powershell
npm test
npm run loc
```

## Documentation

- [docs/status.md](docs/status.md): what has been run, measurements, known issues, missing scope.
- [docs/architecture.md](docs/architecture.md): layers, data flow, diagram, transaction and security design.
- [docs/install.md](docs/install.md): prerequisites and setup.
- [docs/operations.md](docs/operations.md): running, configuration, batch jobs, logs.
- [docs/troubleshooting.md](docs/troubleshooting.md): common failures and fixes.
- [docs/backup-restore.md](docs/backup-restore.md): copying and restoring the demo database.
- [docs/network-matrix.md](docs/network-matrix.md): ports, bindings and outbound traffic.
- [docs/dependencies.md](docs/dependencies.md): dependency inventory with versions.
- [docs/research-log.md](docs/research-log.md): sources consulted and what was verified.
- [docs/reference-workflow-mapping.md](docs/reference-workflow-mapping.md): functional scope mapped to implemented artifacts.
- [docs/limitations.md](docs/limitations.md): known limits, including Node 14 end-of-life and the sqlite3 fallback.
- [docs/project-summary.html](docs/project-summary.html) and [docs/token-usage-and-time.html](docs/token-usage-and-time.html): summary pages.

## Layout

- `server/`: config, HTTP app, services (business rules), domain (money, dates, rating), security, DB access, batch jobs.
- `client/src/`: React class components, Redux store, views.
- `tests/server/`, `tests/client/`: Jest suites. `tests/e2e/`: end-to-end browser script `full-e2e.js` (with `lib.js` helpers) and the earlier `acceptance.js` (puppeteer-core driving local Edge).
- `screen/`: screenshots and results from the latest end-to-end run ([index](screen/index.md), `e2e-results.json`).
- `scripts/`: database CLI, LOC counter, PowerShell start/stop/environment-check.
- `docs/`: documentation and evidence (`docs/evidence/`).
