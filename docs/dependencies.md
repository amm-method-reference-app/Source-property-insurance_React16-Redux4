# Dependency inventory

Versions are the exact pins in `package.json`, confirmed with `npm ls --depth=0` on this machine. The lock file is `package-lock.json`.

## Runtime (dependencies)

| Package | Version | Purpose |
| --- | --- | --- |
| express | 4.17.1 | HTTP API and static files |
| sqlite3 | 5.0.0 | SQLite driver (native binding, prebuilt for Windows x64) |
| react | 16.14.0 | Client UI (class components) |
| react-dom | 16.14.0 | Client rendering |
| redux | 4.0.5 | State store |
| react-redux | 7.2.2 | `connect()` bindings |
| redux-thunk | 2.3.0 | Async actions (API calls) |

## Build and test (devDependencies)

| Package | Version | Purpose |
| --- | --- | --- |
| @babel/core | 7.12.3 | Transpiler core |
| @babel/preset-env | 7.12.1 | Targets Node 14 and Chrome 70 |
| @babel/preset-react | 7.12.1 | JSX |
| babel-loader | 8.1.0 | webpack integration |
| webpack | 4.44.2 | Client bundler |
| webpack-cli | 3.3.12 | Build command |
| html-webpack-plugin | 4.5.0 | Writes `dist/index.html` with inline CSS |
| jest | 26.6.3 | Test runner (server and jsdom client projects) |
| babel-jest | 26.6.3 | Jest transform |
| supertest | 4.0.2 | HTTP tests against the real app |
| puppeteer-core | 5.5.0 | Browser acceptance (drives local Edge; no bundled Chromium) |

## Not used

Enzyme and `react-test-renderer` are **not** installed. Client tests use `react-dom/test-utils`. No class-properties Babel plugin is used.

## Platform

- Node.js 14.15.1 (portable, SHA-256 verified at download; see [research-log.md](research-log.md)).
- npm 6.14.8.
- Microsoft Edge (installed, used only by the acceptance script).

## Notes

- `npm ci` reports advisories from the pinned dependency set. See [limitations.md](limitations.md). Not re-audited in this build.
- Transitive dependencies are fixed by `package-lock.json`.
