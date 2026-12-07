import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /fallback\.spec\.ts/ },
    {
      // Simulates a browser without WebCodecs (see tests/e2e/fallback.spec.ts).
      name: 'chromium-no-webcodecs',
      testMatch: /fallback\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } },
    },
  ],
  webServer: {
    // Tests run against a production build, the same code users get.
    command: `cd apps/web && node scripts/copy-assets.mjs && node_modules/.bin/next build && node_modules/.bin/next start --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
