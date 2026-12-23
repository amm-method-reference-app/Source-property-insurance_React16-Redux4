'use strict';

const crypto = require('crypto');

// scrypt parameters (Node built-in; available since Node 10.5). N=2^14, r=8, p=1 is the
// OWASP-era baseline for interactive logins on 2020 hardware.
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 };
const SCHEME = 'scrypt';

function deriveKey(password, salt, params) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      params.keyLength,
      { N: params.N, r: params.r, p: params.p, maxmem: params.maxmem },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** Returns "scrypt$N$r$p$saltBase64$hashBase64" with a fresh random 16-byte salt per call. */
async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(16);
  const key = await deriveKey(password, salt, SCRYPT);
  return [SCHEME, SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== SCHEME) return false;
  const params = {
    N: Number(parts[1]),
    r: Number(parts[2]),
    p: Number(parts[3]),
    keyLength: SCRYPT.keyLength,
    maxmem: SCRYPT.maxmem,
  };
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const actual = await deriveKey(password, salt, params);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** One-time temporary password (14 URL-safe characters) shown to an administrator once. */
function generateTemporaryPassword() {
  return crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, 'x').slice(0, 14);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

module.exports = { hashPassword, verifyPassword, generateTemporaryPassword, sha256Hex };
