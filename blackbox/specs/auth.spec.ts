import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from '../support/global-setup.ts';
import { APP, agent, STATE } from '../support/world.ts';

const nobody = { storageState: { cookies: [], origins: [] } };

test.describe('signed out', () => {
  test.use(nobody);

  test('AUTH-1 a stranger sees only the sign-in page, on every address @phone', async ({ page }) => {
    const someInvoice = (await agent().get('/invoices')).body.invoices[0].id;
    for (const path of ['/', '/settings', '/clients', '/schedules', `/invoices/${someInvoice}`, '/invoices/new']) {
      await page.goto(path);
      await expect(page.getByLabel('Email'), path).toBeVisible();
      await expect(page.getByText(/USD|EUR|Acme|racun|accountant/i), path).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Settings' }), path).toHaveCount(0);
    }
  });

  test('AUTH-3 any other account is refused and sees nothing', async ({ page }) => {
    await signIn(page, 'someone.else@example.test');
    await expect(page.getByText(/not allowed|isn't allowed|only|refused|no access/i)).toBeVisible();
    await expect(page.getByText(/USD|EUR|Acme/)).toHaveCount(0);
  });

  test('AUTH-6 the privacy page is public', async ({ page }) => {
    await page.goto('/privacy.html');
    await expect(page.getByRole('heading', { name: /privacy/i })).toBeVisible();
  });
});

test('AUTH-2 the owner signs in and lands on the invoice list', async ({ browser }) => {
  const page = await (await browser.newContext({ ...nobody, baseURL: APP })).newPage();
  await signIn(page);
  await expect(page.getByRole('heading', { name: /^Invoices/ })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
});

test('AUTH-4 the API gives nothing without a valid token @once', async () => {
  for (const token of ['', 'inv_made-up-token', 'not-even-a-token']) {
    for (const path of ['/invoices', '/clients', '/settings', '/schedules']) {
      const res = await agent(token).get(path);
      expect(res.status, `${path} with "${token}"`).toBe(401);
      expect(JSON.stringify(res.body), path).not.toMatch(/Acme|USD|invoice_/);
    }
  }
});

test('AUTH-5 signing out ends the session; Back shows nothing private', async ({ browser }) => {
  const page = await (await browser.newContext({ ...nobody, baseURL: APP })).newPage();
  await signIn(page);
  await expect(page.getByRole('table')).toBeVisible();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const signInPage = page.getByRole('button', { name: /sign-in link/i });
  await expect(signInPage).toBeVisible();
  await page.goBack();
  await expect(signInPage).toBeVisible();
  await expect(page.getByText(/accountant|Business profile/i)).toHaveCount(0);

  // signing out may end every session; sign in again so the following tests start signed in
  const fresh = await (await browser.newContext({ ...nobody, baseURL: APP })).newPage();
  await signIn(fresh);
  await expect(fresh.getByRole('table')).toBeVisible();
  writeFileSync(join(STATE, 'owner.json'), JSON.stringify(await fresh.context().storageState()));
});
