import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';
import { ACCOUNTANT, APP, OWNER, STATE, signInInbox } from './world.ts';

/** Signs in through the sign-in page with the link from the inbox (local sign-in), as the owner would. */
export async function signIn(page: Page, email = OWNER) {
  const since = Date.now();
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  // local sign-in allows one link request per second; ask again if throttled
  await expect(async () => {
    await page.getByRole('button', { name: /sign-in link/i }).click();
    await expect(page.getByText(/check your inbox/i)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const mail = await signInInbox.waitFor(email, '', since);
  const link = /href="([^"]+verify[^"]+)"/.exec(mail.html)?.[1]?.replaceAll('&amp;', '&');
  if (!link) throw new Error('No sign-in link in the email');
  await page.goto(link);
}

/** The owner signs in once (the session is reused by every test) and makes an API token for the agent. */
export default async function globalSetup() {
  mkdirSync(STATE, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL: APP });
  await signIn(page);
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await page.context().storageState({ path: join(STATE, 'owner.json') });

  await page.goto('/settings');
  await page.getByLabel('Token name').fill(`blackbox-agent-${Date.now()}`);
  await page.getByRole('button', { name: 'Create token' }).click();
  const token = (await page.getByText(/^inv_/).textContent())!.trim();
  writeFileSync(join(STATE, 'agent-token'), token);

  // Known starting point: the accountant's two addresses, the owner in CC.
  await page.getByLabel("Accountant's email").fill(`${ACCOUNTANT.office}, ${ACCOUNTANT.bookkeeper}`);
  const cc = page.getByRole('checkbox', { name: /Send me a copy/ });
  if (!(await cc.isChecked())) await cc.check();
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toBeVisible();
  await browser.close();
}
