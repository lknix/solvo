import { expect, test } from '@playwright/test';
import { apiAs, createAcmeDraft } from './helpers.ts';

test('home lists the year with stats and an approval banner for drafts', async ({ page }) => {
  await page.goto('/');
  // the nine 2026 invoices issued before the app, imported as sent
  const table = page.getByRole('table');
  for (const n of ['001', '002', '003', '004', '005', '006', '007', '008', '009']) {
    await expect(table.getByRole('row', { name: new RegExp(`${n}-2026`) })).toContainText('Sent');
  }
  await expect(table.getByRole('row', { name: /003-2026/ })).toContainText('9,750.00');
  await expect(table.getByRole('row', { name: /003-2026/ })).toContainText('8,479.74');
  await expect(table.getByRole('row', { name: /009-2026/ })).toContainText('5,724.35');
  // The stats add up what's on screen (other scenarios may have sent more invoices by now).
  const sentRows = table.getByRole('row').filter({ hasText: 'Sent' });
  const eurCells = await sentRows.locator('td:nth-child(5)').allTextContents();
  const cents = eurCells.reduce((sum, c) => sum + Math.round(Number(c.replaceAll(',', '')) * 100), 0);
  expect(cents).toBeGreaterThanOrEqual(5329988); // at least the imported 53,299.88
  const eur = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
  await expect(page.getByTestId('stat-eur')).toContainText(`EUR ${eur}`);
  await expect(page.getByTestId('stat-count')).toHaveText(String(eurCells.length));
  const { schedules } = await apiAs(page, 'GET', '/api/schedules');
  await expect(page.getByTestId('stat-next')).toContainText(schedules[0].nextIssueDate.replaceAll('-', '/'));

  const draft = await createAcmeDraft(page);
  await page.reload();
  const banner = page.getByTestId(`banner-${draft.id}`);
  await expect(banner).toContainText(draft.provisionalNumber);
  await expect(banner).toContainText('Acme, Inc.');
  await expect(banner).toContainText('USD 10,000.00');
  await expect(banner).toContainText(`ECB ${draft.rate.ecbRate}`);
  await expect(banner.getByRole('link', { name: 'Review' })).toHaveAttribute('href', `/invoices/${draft.id}`);
  await expect(table.getByRole('row').filter({ has: page.locator(`a[href="/invoices/${draft.id}"]`) })).toContainText('Draft');
});

test('approve from the banner sends to the accountant', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page);
  await page.reload();
  await page.getByTestId(`banner-${draft.id}`).getByRole('button', { name: 'Approve & send' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('racunovodja@example.si');
  await dialog.getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByText(/sent to racunovodja@example\.si/)).toBeVisible();
  await expect(page.getByTestId(`banner-${draft.id}`)).toHaveCount(0);
  await expect(
    page
      .getByRole('table')
      .getByRole('row')
      .filter({ has: page.locator(`a[href="/invoices/${draft.id}"]`) }),
  ).toContainText('Sent');
});

test('dark mode follows the OS setting', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('table')).toBeVisible();
});

test('approve refuses content that changed after the page loaded, then shows the new figures', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page);
  await page.reload();
  const banner = page.getByTestId(`banner-${draft.id}`);
  await expect(banner).toContainText('USD 10,000.00');
  // an agent adds a bonus while the page is open
  const { apiAs } = await import('./helpers.ts');
  await apiAs(page, 'POST', `/api/invoices/${draft.id}/lines`, { description: 'Annual bonus', amount: '5000' });
  await banner.getByRole('button', { name: 'Approve & send' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Approve & send' }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed since you loaded it');
  await expect(dialog).toContainText('USD 15,000.00');
  await dialog.getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByText(/sent to racunovodja@example\.si/)).toBeVisible();
});
