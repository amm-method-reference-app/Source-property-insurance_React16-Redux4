'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { start } = require('../../server');
const { seedDemoData } = require('../../server/db/seed');

/** Fixed "today" used across the suites; matches the seed's as-of date. */
const NOW = '2026-12-22T09:00:00.000Z';

/** Thin supertest wrapper that adds the bearer token and the /api prefix. */
function apiClient(baseUrl, token) {
  const call = (method, url, body) => {
    let req = request(baseUrl)[method](`/api${url}`);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    get: (url) => call('get', url),
    post: (url, body) => call('post', url, body || {}),
    put: (url, body) => call('put', url, body || {}),
  };
}

/**
 * Starts the real server on an ephemeral loopback port against a fresh temporary demo database.
 * `seed: false` leaves the database empty. The returned `clock` can be advanced by tests.
 */
async function createTestApp(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-test-'));
  const dbPath = options.dbPath || path.join(dir, 'demo-test.sqlite');
  const time = { value: Date.parse(options.now || NOW) };
  const clock = () => new Date(time.value);
  const handle = await start(Object.assign({
    dbPath, port: 0, logDir: null, jobsEnabled: false, clock,
  }, options.config || {}));
  let passwords = {};
  if (options.seed !== false) {
    passwords = (await seedDemoData(handle.db)).passwords;
  }
  const tokens = {};
  const app = {
    dir,
    dbPath,
    handle,
    db: handle.db,
    url: handle.url,
    passwords,
    clock,
    time,
    advanceMinutes(minutes) { time.value += minutes * 60000; },
    anonymous: () => apiClient(handle.url),
    withToken: (token) => apiClient(handle.url, token),
    async login(username, password) {
      const res = await request(handle.url).post('/api/auth/login')
        .send({ username, password: password || passwords[username] });
      return res;
    },
    /** Signs in once per user and reuses the session for the rest of the suite. */
    async as(username) {
      if (!tokens[username]) {
        const res = await app.login(username);
        if (res.status !== 200) throw new Error(`Login failed for ${username}: ${res.status}`);
        tokens[username] = res.body.token;
      }
      return apiClient(handle.url, tokens[username]);
    },
    async close() {
      await handle.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return app;
}

/** Finds a bound policy the suites may use, avoiding those with claims or open invoices when asked. */
async function findPolicy(db, where, params = []) {
  return db.get(`SELECT * FROM policies WHERE ${where} ORDER BY policy_id LIMIT 1`, params);
}

module.exports = { createTestApp, apiClient, findPolicy, NOW };
