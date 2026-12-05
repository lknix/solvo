import { expect, test } from '@playwright/test';
import { login } from './helpers.ts';

test.describe('sign-in', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('magic-link sign-in shows the app shell', async ({ page }) => {
    await login(page);
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  });
});
