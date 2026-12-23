'use strict';

const fs = require('fs');
const path = require('path');

const SECRET_KEY = /(password|secret|token|hash)/i;

/** Redacts values whose keys look like credentials so they never reach the log. */
function sanitize(fields) {
  const out = {};
  Object.keys(fields || {}).forEach((key) => {
    out[key] = SECRET_KEY.test(key) ? '[redacted]' : fields[key];
  });
  return out;
}

/**
 * JSON-lines logger writing to logs/app.log. Errors are also echoed to stderr.
 * Passing `logDir` as null disables file output (used by tests).
 */
function createLogger({ logDir = null, consoleOutput = false, clock = () => new Date() } = {}) {
  let stream = null;
  if (logDir) {
    fs.mkdirSync(logDir, { recursive: true });
    stream = fs.createWriteStream(path.join(logDir, 'app.log'), { flags: 'a' });
  }

  function write(level, message, fields) {
    const entry = Object.assign({ ts: clock().toISOString(), level, msg: message }, sanitize(fields));
    const line = `${JSON.stringify(entry)}\n`;
    if (stream) stream.write(line);
    if (consoleOutput || level === 'error') process.stderr.write(line);
  }

  return {
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
    close: () => new Promise((resolve) => (stream ? stream.end(resolve) : resolve())),
  };
}

module.exports = { createLogger, sanitize };
