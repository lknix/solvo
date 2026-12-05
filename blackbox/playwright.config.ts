import { defineConfig, devices } from '@playwright/test';

// Black-box suite: tests the app only from outside (screen, API with a token, inboxes, Drive folder,
// downloads) against the production image running locally. Start it with blackbox/run.sh.
// Test titles start with the contract IDs from docs/behaviour-contract.md.
//   @phone  also runs on both phones     @once  runs once, in desktop Chrome (scheduler, API-only, global changes)
export default defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  globalSetup: './support/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1, // one shared app: numbering and settings are global
  retries: process.env.CI ? 1 : 0, // CI reports a scenario that passes on retry as flaky instead of failing the run
  reporter: [['list'], ['html', { outputFolder: './report', open: 'never' }]],
  use: {
    baseURL: process.env.BLACKBOX_URL ?? 'http://localhost:8080',
    storageState: `${import.meta.dirname}/.state/owner.json`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'once', use: { ...devices['Desktop Chrome'] }, grep: /@once/ },
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] }, grepInvert: /@once/ },
    { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] }, grepInvert: /@once/ },
    { name: 'desktop-safari', use: { ...devices['Desktop Safari'] }, grepInvert: /@once/ },
    { name: 'android', use: { ...devices['Pixel 7'] }, grep: /@phone/, grepInvert: /@once/ },
    { name: 'iphone', use: { ...devices['iPhone 15'] }, grep: /@phone/, grepInvert: /@once/ },
  ],
});
