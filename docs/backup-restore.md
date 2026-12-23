# Backup and restore

The demo database is one SQLite file: `data/demo.sqlite`. It is synthetic data, but treat it the same way you would any local data file.

**Status:** documented procedure only. The copy-and-restore steps below are plain file operations and were **not** exercised as a recorded test in this build.

## Backup

1. Stop the server with `scripts\stop-demo.ps1`. A copy taken while the server is writing may be inconsistent.
2. Copy the file to a dated name:

```powershell
Copy-Item data\demo.sqlite ("backups\demo-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".sqlite") -Force
```

The `backups\` folder is not created by this project. Create it first (`New-Item -ItemType Directory backups`). Keep backups out of the repository.

## Restore

1. Stop the server.
2. Copy a backup over the live file:

```powershell
Copy-Item backups\demo-YYYYMMDD-HHMMSS.sqlite data\demo.sqlite -Force
```

3. Start the server again with `scripts\start-demo.ps1`.

The restored file must still hold the demo title marker (`app_config.database_title = 'PropertyInsurance-DEMO-LOCAL'`). The app checks it on open and refuses a file without it.

## Credentials

`demo-credentials.txt` is generated once, at seed time. A restore of the database does not change it. If you reset and reseed, the file is rewritten with new passwords.
