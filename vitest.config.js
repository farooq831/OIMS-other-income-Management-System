import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'shared', include: ['shared/test/**/*.test.js'] },
      },
      {
        test: {
          name: 'server',
          include: ['server/test/**/*.test.js'],
          globalSetup: ['server/test/globalSetup.js'],
          // Tests always use the "test" area of the test database, never the real one.
          env: { NODE_ENV: 'test', DB_SCHEMA: 'test', BCRYPT_ROUNDS: '4', LOGIN_IP_MAX_FAILURES: '1000' },
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
