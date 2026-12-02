import { defineConfig } from '@playwright/test';

// End-to-end tests drive the Microsoft Edge already installed on this computer (no browser download).
// They run their own copy of the app on ports 4210/5183 with the "e2e" area of the TEST database,
// so a normal `npm run dev` on 4200/5173 is not disturbed.
const API_PORT = 4210;
const WEB_PORT = 5183;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    channel: 'msedge',
    headless: true,
    viewport: { width: 1366, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/prepare.js && node server/src/index.js',
      env: {
        SKANS_DEMO: '1',
        DB_SCHEMA: 'e2e',
        PORT: String(API_PORT),
        LOG_LEVEL: 'warn',
        LOGIN_IP_MAX_FAILURES: '1000',
      },
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'npm run dev -w client',
      env: { SKANS_API_PORT: String(API_PORT), SKANS_WEB_PORT: String(WEB_PORT) },
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
