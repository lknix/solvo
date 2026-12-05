import { defineConfig } from '@playwright/test';

const E2E_ECB_PORT = 54401;

// Needs the local Supabase (`pnpm db:start`); starts `pnpm dev` itself unless it is already running.
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 60_000,
  workers: 1,
  use: {
    storageState: 'e2e/.auth/owner.json',
    baseURL: 'http://localhost:5173',
    viewport: { width: 1280, height: 860 },
    trace: 'retain-on-failure',
  },
  // A stand-in ECB (the black-box one), so results never depend on the live ECB being up.
  webServer: [
    {
      command: 'node blackbox/env/fake-ecb.mjs',
      env: { PORT: String(E2E_ECB_PORT), FAKE_ECB_UNTIL_TODAY: '1' },
      url: `http://127.0.0.1:${E2E_ECB_PORT}/`,
      reuseExistingServer: true,
    },
    {
      command: 'pnpm dev',
      env: { ECB_API_URL: `http://127.0.0.1:${E2E_ECB_PORT}/service/data/EXR` },
      url: 'http://localhost:5173/api/openapi.json', // the web dev server, proxying to the API
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
