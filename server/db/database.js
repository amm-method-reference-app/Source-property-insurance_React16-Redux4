'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');

class DatabaseError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'DatabaseError';
    this.code = 'DATABASE_UNAVAILABLE';
    this.cause = cause;
  }
}

/** Serialises database work so transactions never interleave on the single connection. */
class Mutex {
  constructor() {
    this.tail = Promise.resolve();
  }

  run(task) {
    const result = this.tail.then(() => task());
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}

function callRun(conn, sql, params) {
  return new Promise((resolve, reject) => {
    conn.run(sql, params, function onDone(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function callGet(conn, sql, params) {
  return new Promise((resolve, reject) => {
    conn.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

function callAll(conn, sql, params) {
  return new Promise((resolve, reject) => {
    conn.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

/**
 * Thin promise wrapper over one SQLite connection.
 *
 * Rules:
 *  - `run/get/all` wait for any in-flight transaction to finish.
 *  - Code running inside `transaction(work)` must use the `tx` object it is given;
 *    calling `db.*` from inside `work` would wait on itself and deadlock.
 *  - If `work` throws, the transaction is rolled back and nothing is persisted.
 */
class Database {
  constructor(filePath) {
    this.filePath = filePath;
    this.conn = null;
    this.mutex = new Mutex();
  }

  open() {
    if (this.conn) return Promise.resolve(this);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    return new Promise((resolve, reject) => {
      const conn = new sqlite3.Database(
        this.filePath,
        sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE,
        (openErr) => {
          if (openErr) {
            reject(new DatabaseError(`Cannot open database file: ${openErr.message}`, openErr));
            return;
          }
          conn.configure('busyTimeout', 5000);
          conn.run('PRAGMA foreign_keys = ON', (pragmaErr) => {
            if (pragmaErr) {
              reject(new DatabaseError('Cannot enable foreign key enforcement', pragmaErr));
              return;
            }
            this.conn = conn;
            resolve(this);
          });
        },
      );
    });
  }

  ensureOpen() {
    if (!this.conn) throw new DatabaseError('Database connection is not open');
  }

  run(sql, params = []) {
    return this.mutex.run(() => {
      this.ensureOpen();
      return callRun(this.conn, sql, params);
    });
  }

  get(sql, params = []) {
    return this.mutex.run(() => {
      this.ensureOpen();
      return callGet(this.conn, sql, params);
    });
  }

  all(sql, params = []) {
    return this.mutex.run(() => {
      this.ensureOpen();
      return callAll(this.conn, sql, params);
    });
  }

  exec(sql) {
    return this.mutex.run(() => {
      this.ensureOpen();
      return new Promise((resolve, reject) => {
        this.conn.exec(sql, (err) => (err ? reject(err) : resolve()));
      });
    });
  }

  /**
   * Runs `work(tx)` inside BEGIN IMMEDIATE ... COMMIT. Any thrown error rolls back every
   * statement issued through `tx`, so callers never see partial updates.
   */
  transaction(work) {
    return this.mutex.run(async () => {
      this.ensureOpen();
      const conn = this.conn;
      const tx = {
        run: (sql, params = []) => callRun(conn, sql, params),
        get: (sql, params = []) => callGet(conn, sql, params),
        all: (sql, params = []) => callAll(conn, sql, params),
      };
      await callRun(conn, 'BEGIN IMMEDIATE');
      try {
        const result = await work(tx);
        await callRun(conn, 'COMMIT');
        return result;
      } catch (err) {
        try {
          await callRun(conn, 'ROLLBACK');
        } catch (rollbackErr) {
          // The original error is the one worth reporting; the rollback failure is secondary.
        }
        throw err;
      }
    });
  }

  ping() {
    return this.get('SELECT 1 AS ok').then((row) => row.ok === 1);
  }

  close() {
    return this.mutex.run(
      () =>
        new Promise((resolve) => {
          if (!this.conn) {
            resolve();
            return;
          }
          this.conn.close(() => {
            this.conn = null;
            resolve();
          });
        }),
    );
  }
}

module.exports = { Database, DatabaseError };
