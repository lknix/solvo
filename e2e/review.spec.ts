import { expect, test } from '@playwright/test';
import { apiAs, createAcmeDraft, latestMail } from './helpers.ts';

test('review screen shows the draft, rate calculation and live PDF preview', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);

  await expect(page.getByRole('heading', { name: new RegExp(draft.provisionalNumber) })).toBeVisible();
  await expect(page.getByLabel('Invoice date')).toHaveValue('2026-10-23');
  await expect(page.getByLabel('Due date')).toHaveValue('2026-10-28');
  const rate = page.getByTestId('rate-box');
  await expect(rate).toContainText('EUR 8,899.17');
  await expect(rate).toContainText(`ECB reference rate EUR/USD ${draft.rate.ecbRate} on 2026/10/23`);
  await expect(rate).toContainText(`10,000.00 ÷ ${draft.rate.ecbRate} = 8,899.17`);
  await expect(page.getByTestId('recipient')).toContainText('racunovodja@example.si');
  await expect(page.getByTestId('pdf-preview').getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/USD 10,000\.00/);
});

test('adding a bonus line updates totals, EUR and the event log', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);

  await page.getByRole('button', { name: '+ Add line' }).click();
  await page.getByLabel('New line description').fill('Annual bonus');
  await page.getByLabel('New line amount').fill('5,000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  await expect(page.getByTestId('total')).toContainText('USD 15,000.00');
  await expect(page.getByTestId('rate-box')).toContainText('EUR 13,348.76');
  await expect(page.getByTestId('event-log')).toContainText('Line added');
  await expect(page.getByTestId('event-log')).toContainText('total 10000.00 → 15000.00');
});

test('editing a line amount saves and recomputes', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);
  const amount = page.getByLabel('Amount for line 1');
  await amount.fill('11,000.00');
  await amount.blur();
  await expect(page.getByTestId('total')).toContainText('USD 11,000.00');
  const fresh = await apiAs(page, 'GET', `/api/invoices/${draft.id}`);
  expect(fresh.total).toBe('11000.00');
});

test('a weekend exchange date shows the ECB error and keeps the draft unchanged', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);
  await page.getByLabel('Exchange rate date').fill('2026-10-24');
  await page.getByLabel('Exchange rate date').blur();
  await expect(page.getByRole('alert')).toContainText('No ECB rate published for USD on 2026-10-24');
  await expect(page.getByTestId('rate-box')).toContainText('on 2026/10/23');
});

test('approving from the review screen sends it and locks the invoice', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByTestId('sent-note')).toContainText('Sent');
  await expect(page.getByTestId('sent-note')).toContainText('racunovodja@example.si');
  await expect(page.getByLabel('Invoice date')).toBeDisabled();
  await expect(page.getByRole('button', { name: '+ Add line' })).toHaveCount(0);
  const mail = await latestMail('racunovodja@example.si', `Račun ${draft.provisionalNumber}`, since);
  expect(mail.attachments).toBe(1);
});

test('new invoice: pick a client, then edit the created draft', async ({ page }) => {
  await page.goto('/invoices/new');
  await page.getByLabel('Client').selectOption({ label: 'Acme, Inc.' });
  await page.getByLabel('Invoice date').fill('2026-10-23');
  await page.getByLabel('Amount', { exact: true }).fill('2,500');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('total')).toContainText('USD 2,500.00');
  await expect(page.getByLabel('Description for line 1')).toHaveValue('Software engineering and consulting services');
});
