'use strict';

const { loadConfig } = require('./config');
const { createLogger } = require('./logging/logger');
const { openDemoDatabase } = require('./db/init');
const { createServices } = require('./services');
const { createJobRunner } = require('./jobs/batch');
const { createApp } = require('./http/app');

/**
 * Starts the HTTP API and the database connection. Returns a handle with `close()` so tests and
 * the process signal handlers can shut down cleanly (stop timers, close server, close database).
 */
async function start(overrides = {}) {
  const config = loadConfig(overrides);
  const clock = overrides.clock || (() => new Date());
  const logger = createLogger({ logDir: overrides.logDir === undefined ? config.logDir : overrides.logDir, consoleOutput: Boolean(overrides.consoleOutput) });
  const db = await openDemoDatabase(config.dbPath);
  const services = createServices({ db, config, clock, logger });
  const jobs = createJobRunner({ db, config, clock, logger, services });
  const app = createApp({ services, jobs, config, logger, db, clock });

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(config.port, config.host, () => resolve(s));
    s.on('error', reject);
  });
  const address = server.address();
  logger.info('server listening', { host: address.address, port: address.port, database: config.databaseTitle });
  jobs.startScheduler();

  let closed = false;
  return {
    config,
    url: `http://${config.host}:${address.port}`,
    async close() {
      if (closed) return;
      closed = true;
      jobs.stopScheduler();
      await new Promise((resolve) => server.close(() => resolve()));
      await db.close();
      logger.info('server stopped');
      await logger.close();
    },
    db,
    services,
    jobs,
  };
}

module.exports = { start };

if (require.main === module) {
  start({ consoleOutput: true })
    .then((handle) => {
      const stop = () => {
        handle.close().then(() => process.exit(0), () => process.exit(1));
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      process.stdout.write(`Property insurance demo API listening at ${handle.url}\n`);
    })
    .catch((err) => {
      process.stderr.write(`Failed to start: ${err.message}\n`);
      process.exit(1);
    });
}
