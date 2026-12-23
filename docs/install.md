# Install

**Verified by execution:** the steps below were run in this order on Windows 11 with a portable Node.js 14.15.1, Microsoft Edge installed, and the dependencies already present in the workspace. A full clean-checkout install is listed as not run in [status.md](status.md).

## Prerequisites

- Windows 10 or 11, 64-bit. The sqlite3 5.0.0 binding used here is `napi-v3-win32-x64`.
- Node.js **14.15.1** (LTS at the time of the project's dependency set; end of life 2023-04-30). Node 16 or later is not supported by these pinned versions in testing.
- npm 6.14.8 (bundled with Node 14.15.1).
- Microsoft Edge, only if you want to run the browser acceptance script.
- Free disk space for `node_modules` (several hundred MB).

No Python, Visual Studio or C++ build tools are needed, because sqlite3 5.0.0 ships a prebuilt Windows binding.

## Steps

```powershell
# 1. Put Node 14 on PATH (or set NODE_HOME to a folder containing node.exe for the check script)
node -v        # expect v14.15.1

# 2. Install exact dependencies from the lock file
npm ci

# 3. Build the client into dist/
npm run build

# 4. Create the demo database (refuses if the file already exists)
npm run db:init

# 5. Load synthetic data into the empty demo database; writes demo-credentials.txt
npm run db:seed

# 6. Check the environment
powershell -ExecutionPolicy Bypass -File scripts\env-check.ps1
```

Then follow the start steps in the [README](../README.md).

## Notes

- `npm ci` may report several dozen advisories. These come from the pinned 2020-era dependency set. See [limitations.md](limitations.md).
- `demo-credentials.txt` is created once by `db:seed`. Keep it local. It is git-ignored.
- To rebuild from nothing, stop the server, run `node scripts\db-cli.js reset "DELETE DEMO DATA"` (the typed phrase is required), then repeat steps 4 and 5.
