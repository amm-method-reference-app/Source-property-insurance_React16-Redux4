'use strict';

const { hashPassword, verifyPassword, generateTemporaryPassword, sha256Hex } = require('../../../server/security/password');

describe('scrypt password storage', () => {
  test('stores a self-describing scrypt record', async () => {
    const stored = await hashPassword('Correct-horse-1');
    const parts = stored.split('$');
    expect(parts).toHaveLength(6);
    expect(parts[0]).toBe('scrypt');
    expect(parts[1]).toBe('16384');
    expect(Buffer.from(parts[4], 'base64')).toHaveLength(16);
    expect(stored).not.toContain('Correct-horse-1');
  });

  test('each hash uses a fresh salt, so equal passwords store differently', async () => {
    const a = await hashPassword('Same-password-9');
    const b = await hashPassword('Same-password-9');
    expect(a).not.toBe(b);
    expect(a.split('$')[4]).not.toBe(b.split('$')[4]);
  });

  test('verifies the right password and rejects a wrong one', async () => {
    const stored = await hashPassword('Correct-horse-1');
    await expect(verifyPassword('Correct-horse-1', stored)).resolves.toBe(true);
    await expect(verifyPassword('correct-horse-1', stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);
  });

  test('rejects malformed or foreign stored values without throwing', async () => {
    await expect(verifyPassword('x', 'garbage')).resolves.toBe(false);
    await expect(verifyPassword('x', 'md5$1$2$3$4$5')).resolves.toBe(false);
    await expect(verifyPassword('x', null)).resolves.toBe(false);
    await expect(verifyPassword(undefined, 'scrypt$16384$8$1$AAAA$BBBB')).resolves.toBe(false);
  });

  test('refuses an empty password when hashing', async () => {
    await expect(hashPassword('')).rejects.toThrow('Password must be a non-empty string');
  });
});

describe('temporary passwords and token hashing', () => {
  test('temporary passwords are 14 URL-safe characters and differ between calls', () => {
    const one = generateTemporaryPassword();
    const two = generateTemporaryPassword();
    expect(one).toHaveLength(14);
    expect(one).toMatch(/^[A-Za-z0-9]+$/);
    expect(one).not.toBe(two);
  });

  test('sha256Hex matches the published test vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
