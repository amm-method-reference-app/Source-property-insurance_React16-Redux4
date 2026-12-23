# Network matrix

| Component | Binds to | Port | Direction | Used for | Notes |
| --- | --- | --- | --- | --- | --- |
| Demo API and SPA (Express) | 127.0.0.1 | `APP_PORT` (default 3000) | Inbound, local only | Serves `dist/` and `/api` | Loopback only. `APP_HOST` should stay 127.0.0.1. |
| Browser (user) | Local | Same port | Outbound to 127.0.0.1 | Viewing the app | No external hosts are contacted by the page. |
| Acceptance script (puppeteer-core) | Local | Remote debugging to the local Edge process | Local | Browser acceptance | Drives the installed Microsoft Edge; does not download Chromium. |
| npm (install only) | Outbound | 443 to the npm registry | Outbound, setup only | `npm ci` | Not needed at runtime. |
| Batch jobs | Local | None | None | Renewal, expiry, fraud, payment, reserve, task reminders | Run inside the API process. |

**Runtime:** the server makes no outbound network calls. Tests and normal operation need no network.

**Verified by execution:** the API started on 127.0.0.1 and answered health checks; `start-demo.ps1` reported the listening address. **Statically checked:** no outbound HTTP client is used in `server/` (checked by reading the source); the only network-capable dependency is Express's listener.
