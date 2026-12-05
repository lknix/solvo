import { expect, test } from '@playwright/test';
import { apiAs, createAcmeDraft, latestMail } from './helpers.ts';

// The accountant gets every invoice at two addresses.
const OFFICE = 'office@accountant.example';
const BOOKKEEPER = 'bookkeeper@accountant.example';

test.afterEach(async ({ page }) => {
  await apiAs(page, 'PATCH', '/api/settings', { accountantEmail: 'racunovodja@example.si' });
});

test('an approved invoice reaches both accountant addresses, with the PDF', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel("Accountant's email").fill(`${OFFICE},${BOOKKEEPER}`);
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toBeVisible();
  await page.reload();
  // the browser shows a multi-address email field without spaces
  await expect(page.getByLabel("Accountant's email")).toHaveValue(new RegExp(`^${OFFICE},\\s?${BOOKKEEPER}$`));

  const draft = await createAcmeDraft(page);
  await page.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`${OFFICE}, ${BOOKKEEPER}`);
  await dialog.getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByTestId('sent-note')).toContainText(BOOKKEEPER);

  const number = (await apiAs(page, 'GET', `/api/invoices/${draft.id}`)).number as string;
  for (const to of [OFFICE, BOOKKEEPER]) {
    const mail = await latestMail(to, `Račun ${number}`, since);
    expect(mail.attachments, to).toBe(1);
    expect(mail.text, to).toContain('USD 10.000,00');
  }
});

test('a mistyped accountant address is refused and nothing changes', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel("Accountant's email").fill(`${OFFICE}, bookkeeper-at-accountant`);
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toHaveCount(0);
  expect((await apiAs(page, 'GET', '/api/settings')).accountantEmail).toBe('racunovodja@example.si');
});
