# Research and sources log

## Search availability

The web-search tool was **unavailable** in this session (the provider returned an error), so the research below uses direct fetches of primary sources. This is disclosed as a limitation. Search results were not used.

## What was fetched and why

| Topic | Source | What it established | Verified how |
| --- | --- | --- | --- |
| Node.js version and end of life | Node.js release README on GitHub (`nodejs/node`) | Node 14 is an LTS line; end of life 2023-04-30 | Read from the fetched document |
| Package versions and release dates | npm registry metadata (`registry.npmjs.org/<package>`) for express, react, react-dom, redux, react-redux, redux-thunk, sqlite3, jest, babel packages, webpack, webpack-cli, html-webpack-plugin, supertest, puppeteer-core | Which versions existed in 2020 and their publish dates | Versions match `package.json` and `npm ls` |
| Changelogs | React and react-redux changelog pages | Partly retrieved; some fetches truncated or empty | Not relied on for any version choice |
| GitHub release metadata | GitHub API | Used to confirm release tags for pinned packages | Read from the fetched responses |
| sqlite3 Windows binary | sqlite3 package metadata | Prebuilt `napi-v3-win32-x64` binding ships with 5.0.0 | Binding file present in `node_modules` and passes the env-check |
| better-sqlite3 | npm metadata | No Windows prebuilt for the target Node version without a compiler | Not used; sqlite3 chosen as the fallback |

The raw fetched files were saved outside the project in `C:\AMM\_research\` (not part of the deliverable). They include npm metadata for each package and the Node README.

## Decisions taken from the research

- **Node.js 14.15.1** rather than a current Node, to match the 2015 to 2020 era. It is portable and was checked by SHA-256 against its release.
- **sqlite3 5.0.0** because it ships a Windows prebuilt for Node 14. better-sqlite3 needs a compiler on this machine, which is not available.
- **React 16.14.0 with class components and react-redux 7.2.2 `connect()`**, matching the requested class-component style.
- **webpack 4.44.2** because webpack 5 requires a newer Node.
- **Jest 26.6.3** because it runs on Node 14. Jest 28 and later removed Node 14 support.

## Not verified

- Historical OS requirements for Windows XP through 7 were not researched in this build, because web search was unavailable. The profile targets Windows 10/11 only.
- Vendor documentation for each pinned version was not individually re-read. Version choices rest on npm metadata and the release README.
