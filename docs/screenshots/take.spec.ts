// The README screenshots. Every name, address and account number here is made up.
import { expect, type Page, test } from '@playwright/test';
import { apiAs } from '../../e2e/helpers.ts';

const OUT = 'docs/screenshots';
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true, animations: 'disabled' });
};

test.describe.configure({ mode: 'serial' }); // the data is made once, in beforeAll

let acmeDraft: { id: string };
let sent: { id: string };

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto('/');
  const api = (method: string, path: string, body?: unknown) => apiAs(page, method, path, body);

  const gbp = await api('POST', '/api/payment-accounts', {
    label: 'Wise GBP',
    currency: 'GBP',
    intro: 'Send the above amount to the following Wise account:',
    accountHolder: 'ANA NOVAK S.P.',
    accountNumber: '12345678',
    routingNumber: '00-00-00',
    bic: 'EXMPGB2L',
  });
  await api('POST', '/api/payment-accounts', {
    label: 'Wise CHF',
    currency: 'CHF',
    intro: 'Send the above amount to the following Wise account:',
    accountHolder: 'ANA NOVAK S.P.',
    accountNumber: 'CH00 0000 0000 0000 0000 0',
    bic: 'EXMPCHZZ',
  });
  const northwind = await api('POST', '/api/clients', {
    key: 'northwind',
    name: 'Northwind Analytics Ltd',
    addressLines: ['21 Example Street', 'London EC1A 1AA', 'United Kingdom'],
    defaultCurrency: 'GBP',
    defaultLineDescription: 'Data platform consulting',
    paymentAccountId: gbp.id,
  });
  await api('POST', '/api/clients', {
    key: 'alpenblick',
    name: 'Alpenblick AG',
    addressLines: ['Musterstrasse 12', '8000 Zürich', 'Switzerland'],
    defaultCurrency: 'CHF',
    defaultLineDescription: 'Mobile app development',
  });
  await api('POST', '/api/schedules', {
    name: 'Northwind monthly',
    clientId: northwind.id,
    currency: 'GBP',
    lines: [{ description: 'Data platform consulting', amount: '4200' }],
    dayOfMonth: 30,
  });

  const { clients } = await api('GET', '/api/clients');
  const acme = clients.find((c: { key: string }) => c.key === 'acme');
  const draft = (clientId: string, issueDate: string, lines: { description: string; amount: string }[]) =>
    api('POST', '/api/invoices', { clientId, issueDate, lines });

  // October: both clients invoiced and sent (dev mode: mail goes to Mailpit, PDFs to .dev-storage/)
  for (const d of [
    await draft(acme.id, '2026-10-30', [{ description: 'Software engineering and consulting services', amount: '6500' }]),
    await draft(northwind.id, '2026-10-30', [{ description: 'Data platform consulting, October 2026', amount: '4200' }]),
  ]) {
    sent = await api('POST', `/api/invoices/${d.id}/approve`, { expectedUpdatedAt: d.updatedAt });
  }
  // November: drafted, waiting for the owner
  acmeDraft = await draft(acme.id, '2026-11-30', [
    { description: 'Software engineering and consulting services, November 2026', amount: '6500' },
    { description: 'On-call support (12 hours)', amount: '1,140' },
  ]);
  await draft(northwind.id, '2026-11-30', [{ description: 'Data platform consulting, November 2026', amount: '4200' }]);
  await page.close();
});

test('home, light and dark', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('table')).toBeVisible();
  await shot(page, 'home');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await shot(page, 'home-dark');
});

test('reviewing a draft, desktop and phone', async ({ page }) => {
  await page.goto(`/invoices/${acmeDraft.id}`);
  const preview = page.getByTestId('pdf-preview').getByRole('img', { name: /Page 1/ });
  await expect(preview).toHaveAccessibleName(/On-call support/);
  await shot(page, 'review');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(preview).toBeVisible();
  await shot(page, 'review-mobile');
});

test('a sent invoice', async ({ page }) => {
  await page.goto(`/invoices/${sent.id}`);
  await expect(page.getByTestId('sent-note')).toContainText('Sent');
  await expect(page.getByTestId('pdf-preview').getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/GBP/);
  // The dev storage path includes the checkout's location; show it relative to the repo.
  await page.evaluate((root) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) n.textContent = n.textContent!.replaceAll(root, '');
  }, `file://${process.cwd()}/`);
  await shot(page, 'review-sent');
});

test('schedules, clients and settings', async ({ page }) => {
  await page.goto('/schedules');
  await expect(page.getByTestId('schedule-Northwind monthly')).toBeVisible();
  await shot(page, 'schedules');
  await page.goto('/clients');
  await expect(page.getByTestId('client-northwind')).toBeVisible();
  await shot(page, 'clients');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Payment accounts' })).toBeVisible();
  await expect(page.getByText('Wise GBP')).toBeVisible();
  await shot(page, 'settings');
});
