'use strict';

const { csvCell, toCsv } = require('../../../server/services/reports');
const { sanitize } = require('../../../server/logging/logger');
const { loadConfig } = require('../../../server/config');

describe('CSV escaping', () => {
  test('plain values pass through unchanged', () => {
    expect(csvCell('Ada')).toBe('Ada');
    expect(csvCell(12)).toBe('12');
  });
  test('null and undefined become empty cells', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
  test('values with commas, quotes or line breaks are quoted, with quotes doubled', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });
  test('formula-like values are neutralised with a leading apostrophe', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+44 cmd')).toBe("'+44 cmd");
    expect(csvCell('@import')).toBe("'@import");
    expect(csvCell('-5')).toBe("'-5");
  });
  test('a formula that also contains a comma is both neutralised and quoted', () => {
    expect(csvCell('=A1,B1')).toBe(`"'=A1,B1"`);
  });
  test('toCsv writes the generated-at comment, a header row and CRLF line endings', () => {
    const columns = [{ header: 'Policy', value: (r) => r.no }, { header: 'Note', value: (r) => r.note }];
    const csv = toCsv(columns, [{ no: 'POL1', note: 'a,b' }], '2026-12-22T09:00:00.000Z');
    expect(csv.split('\r\n')).toEqual([
      '# Generated 2026-12-22T09:00:00.000Z (synthetic demo data)',
      'Policy,Note',
      'POL1,"a,b"',
      '',
    ]);
  });
});

describe('log redaction', () => {
  test('keys that look like credentials are replaced', () => {
    expect(sanitize({ username: 'adj.morgan', password: 'x', approverPassword: 'y', tokenHash: 'z', secret: 's' })).toEqual({
      username: 'adj.morgan',
      password: '[redacted]',
      approverPassword: '[redacted]',
      tokenHash: '[redacted]',
      secret: '[redacted]',
    });
  });
  test('an absent field set yields an empty object', () => {
    expect(sanitize(undefined)).toEqual({});
  });
});

describe('configuration loading', () => {
  test('defaults bind to loopback and point at the demo database', () => {
    const config = loadConfig();
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(3000);
    expect(config.databaseTitle).toBe('PropertyInsurance-DEMO-LOCAL');
    expect(config.sessionIdleMinutes).toBe(30);
  });
  test('overrides win over the environment', () => {
    expect(loadConfig({ port: 0, dbPath: '/tmp/x.sqlite' })).toMatchObject({ port: 0, dbPath: '/tmp/x.sqlite' });
  });
  test('a non-numeric environment value is rejected with the variable name', () => {
    const previous = process.env.APP_PORT;
    process.env.APP_PORT = 'not-a-number';
    try {
      expect(() => loadConfig()).toThrow('APP_PORT must be a number');
    } finally {
      if (previous === undefined) delete process.env.APP_PORT;
      else process.env.APP_PORT = previous;
    }
  });
});
