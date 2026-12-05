import { expect, test } from '@playwright/test';
import { apiAs } from './helpers.ts';

test('schedules: see the Acme schedule and change its amount', async ({ page }) => {
  await page.goto('/schedules');
  const card = page.getByTestId('schedule-Acme monthly');
  await expect(card).toContainText('Acme, Inc.');
  await expect(card).toContainText('USD 6,500.00');
  await expect(card).toContainText('Day 30 of each month');
  // the next run is the 30th (or the ECB business day before it) of this month or the next
  const [shown] = (await apiAs(page, 'GET', '/api/schedules')).schedules;
  expect(shown.nextIssueDate >= new Date().toISOString().slice(0, 7)).toBe(true);
  await expect(card).toContainText(`Next: ${shown.nextIssueDate.replaceAll('-', '/')}`);
  await card.getByRole('button', { name: 'Edit' }).click();
  await card.getByLabel('Amount for line 1').fill('11,000');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('USD 11,000.00');
  const { schedules } = await apiAs(page, 'GET', '/api/schedules');
  expect(schedules[0].lines[0].amount).toBe('11000.00');
  // put it back for other tests
  await apiAs(page, 'PATCH', `/api/schedules/${schedules[0].id}`, {
    lines: [{ description: schedules[0].lines[0].description, amount: '10000' }],
  });
});

test('clients: add a client and fill in an inactive one', async ({ page }) => {
  await page.goto('/clients');
  await expect(page.getByTestId('client-acme')).toContainText('1 Market Street');
  await expect(page.getByTestId('client-globex')).toContainText('Inactive');

  await page.getByRole('button', { name: '+ Add client' }).click();
  const form = page.getByTestId('client-form');
  await form.getByLabel(/^Key/).fill(`umbrella-${Date.now() % 100000}`);
  await form.getByLabel('Name', { exact: true }).fill('Umbrella Ltd');
  await form.getByLabel('Address').fill('1 High Street\nLondon EC1A 1AA');
  await form.getByLabel('Default currency').selectOption('GBP');
  await form.getByLabel('Default line description').fill('Consulting');
  await form.getByRole('button', { name: 'Save client' }).click();
  await expect(page.getByText('Umbrella Ltd')).toBeVisible();

  await page.getByTestId('client-globex').getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByTestId('client-form');
  await edit.getByLabel('Address').fill('Globex d.o.o.\nLjubljana');
  await edit.getByLabel('Active').check();
  await edit.getByRole('button', { name: 'Save client' }).click();
  await expect(page.getByTestId('client-globex')).not.toContainText('Inactive');
});

test('settings: accountant email, payment accounts, tokens and Google status', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByLabel('VAT ID')).toHaveValue('SI12345678');
  const email = page.getByLabel("Accountant's email");
  await email.fill('accountant@example.si');
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toBeVisible();
  expect((await apiAs(page, 'GET', '/api/settings')).accountantEmail).toBe('accountant@example.si');
  await apiAs(page, 'PATCH', '/api/settings', { accountantEmail: 'racunovodja@example.si' });

  await expect(page.getByTestId('payment-accounts')).toContainText('Wise USD');
  await expect(page.getByTestId('payment-accounts')).toContainText('021000021');

  await expect(page.getByTestId('google')).toContainText('Development mode');
  await expect(page.getByTestId('google').getByRole('button', { name: 'Connect Google' })).toBeDisabled();

  await page.getByLabel('Token name').fill('claude-code');
  await page.getByRole('button', { name: 'Create token' }).click();
  const shown = page.getByTestId('new-token');
  await expect(shown).toContainText('inv_');
  const token = (await shown.locator('code').textContent())!.trim();
  const res = await fetch('http://localhost:8787/api/me', { headers: { Authorization: `Bearer ${token}` } });
  expect((await res.json()).actor).toEqual({ kind: 'agent', name: 'claude-code' });

  await page.getByTestId('token-claude-code').first().getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByTestId('token-claude-code').first()).toContainText('Revoked');
  expect((await fetch('http://localhost:8787/api/me', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
});
