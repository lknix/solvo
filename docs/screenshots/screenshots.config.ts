// `pnpm screenshots`: retakes the README screenshots on a freshly reset dev database with fictional data
// (the demo seed plus a little more, added in take.spec.ts). Same dev stack and stand-in ECB as `pnpm e2e`.
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../playwright.config.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const servers = [base.webServer].flat().filter((s) => s !== undefined);

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'take.spec.ts',
  globalSetup: '../../e2e/global-setup.ts',
  webServer: servers.map((s) => ({ ...s, cwd: root })),
  use: { ...base.use, storageState: `${root}e2e/.auth/owner.json`, deviceScaleFactor: 2, trace: 'off' },
});
