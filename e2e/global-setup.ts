import { execSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { apiAs, login } from './helpers.ts';

export const AUTH_STATE = 'e2e/.auth/owner.json';

/** Reset the dev database, then sign in once and save the session for all specs. */
export default async function globalSetup() {
  execSync('pnpm db:migrate && pnpm db:reset', { stdio: 'inherit' });
  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL: 'http://localhost:5173' });
  await login(page);
  // A dev server started without the stand-in ECB (e.g. your own `pnpm dev`) would give live rates.
  const { ecbRate } = await apiAs(page, 'GET', '/api/rates?currency=USD&date=2026-10-23');
  if (ecbRate !== '1.1237') {
    throw new Error('The dev server is using the live ECB. Stop your `pnpm dev`: the e2e run starts its own.');
  }
  await page.context().storageState({ path: AUTH_STATE });
  await browser.close();
}
