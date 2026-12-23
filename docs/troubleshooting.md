# Troubleshooting

Each item was either hit during this build (marked *seen*) or follows directly from the code (marked *from code*).

**`npx` or `node` not found in a shell (seen).** A new Git Bash shell did not have Node 14 on PATH. Fix: `export PATH=/c/AMM/_tools/node-v14.15.1-win-x64:$PATH` in that shell, or add the folder to the PATH in Windows.

**Running only the server or only the client tests (from code).** `jest.config.js` defines two projects, `server` and `client`. The installed Jest 26.6.3 contains `--selectProjects` (found in `node_modules/@jest/core`), and runs with it succeeded during this build. Example: `node node_modules/jest/bin/jest.js --selectProjects server`. Passing a path such as `tests/server` also works.

**`EBUSY: resource busy or locked` when resetting the database (seen).** A running server still has `data/demo.sqlite` open. Stop the server (`scripts\stop-demo.ps1` if you started it with that script), then reset.

**`Refusing to seed: the database already holds users` (seen, expected).** Seeding only works on an empty demo database. Reset first with `node scripts\db-cli.js reset "DELETE DEMO DATA"`, then `db:init` and `db:seed`.

**`Port 3000 on 127.0.0.1 is already in use` (seen).** `start-demo.ps1` refuses the port and reports the process using it. Choose another port with `-Port`, or stop that process if you started it.

**`Client build is missing` or `Demo database is missing` (from code).** Run `npm run build`, and `npm run db:init` then `npm run db:seed`, before starting.

**The page shows "The server cannot be reached" (seen in acceptance).** The API is not running, or the page is on a different port. Check `logs\server.err`.

**Sign-in fails after several attempts (from code).** Five failed attempts lock the account for 15 minutes (HTTP 423). Wait, or lower the threshold for a test run with `LOCKOUT_THRESHOLD`.

**"Your session has ended" (from code).** The token expires after 30 idle minutes. Sign in again. Tokens are held in memory only, so a page reload also signs out.

**A refund or payment asks for a supervisor (from code).** Amounts at or above the threshold need a different user holding the approval permission. The approver must type their own username and password.

**`sqlite3` fails to load (from code).** The native binding is `node_modules\sqlite3\lib\binding\napi-v3-win32-x64\node_sqlite3.node`. If it is missing, run `npm ci` again on Node 14.15.1. Run `scripts\env-check.ps1` to see which check fails.

**Test failures that do not repeat (seen).** One full parallel server run reported 39 failures that did not recur on two later runs. See the known issues in [status.md](status.md).
