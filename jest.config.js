'use strict';

// Two Jest projects: server code runs in Node, client code runs in jsdom (Jest 26 default).
// tests/e2e is a puppeteer script, not a Jest suite, and is excluded.
//
// testTimeout must be set here, not inside a project entry: Jest 26 ignores it per project, so
// the 5 second default applied. Every server suite seeds ten scrypt-hashed users in beforeAll, and
// with many suites starting at once that setup can pass 5 seconds and fail the whole suite.
module.exports = {
  testTimeout: 60000,
  projects: [
    {
      displayName: 'server',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/server/**/*.test.js'],
    },
    {
      displayName: 'client',
      testEnvironment: 'jsdom',
      testMatch: ['<rootDir>/tests/client/**/*.test.js'],
    },
  ],
};
