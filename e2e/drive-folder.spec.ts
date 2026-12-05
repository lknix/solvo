import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { apiAs, createAcmeDraft, latestMail } from './helpers.ts';

// The owner keeps invoices in Drive as SP/<year>/. In development "Drive" is .dev-storage/ on disk.
const STORAGE = join(import.meta.dirname, '..', '.dev-storage');

test.beforeEach(async () => {
  await rm(join(STORAGE, 'SP'), { recursive: true, force: true });
  await mkdir(join(STORAGE, 'SP', '2026'), { recursive: true });
  await mkdir(join(STORAGE, 'SP', 'Paid'), { recursive: true });
});
test.afterEach(async ({ page }) => {
  await apiAs(page, 'DELETE', '/api/drive/folder');
  await rm(join(STORAGE, 'SP'), { recursive: true, force: true });
});

test('choosing the SP folder: approved invoices land in SP/2026 next to the old ones', async ({ page }) => {
  await page.goto('/settings');
  const section = page.getByTestId('drive-folder');
  await expect(section).toContainText('Invoices/2026');

  await section.getByRole('button', { name: 'Choose folder' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'SP', exact: true }).click();
  await expect(section).toContainText('PDFs are saved to SP/2026');
  await page.reload();
  await expect(section).toContainText('PDFs are saved to SP/2026');

  const draft = await createAcmeDraft(page);
  await page.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByTestId('sent-note')).toBeVisible();

  const number = (await apiAs(page, 'GET', `/api/invoices/${draft.id}`)).number as string;
  const pdf = await readFile(join(STORAGE, 'SP', '2026', `invoice_acme-${number}.pdf`));
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect((await latestMail('racunovodja@example.si', `Račun ${number}`, since)).attachments).toBe(1);
});

test("a year folder can't be chosen as the main folder", async ({ page }) => {
  await page.goto('/settings');
  const section = page.getByTestId('drive-folder');
  await section.getByRole('button', { name: 'Choose folder' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'SP/2026', exact: true }).click();
  await expect(section).toContainText('"2026" is a year folder');
  await expect(section).toContainText('Invoices/2026');
});

test("going back to the app's own folder", async ({ page }) => {
  await page.goto('/settings');
  await apiAs(page, 'PUT', '/api/drive/folder', { id: 'SP' });
  await page.reload();
  const section = page.getByTestId('drive-folder');
  await expect(section).toContainText('SP/2026');
  await section.getByRole('button', { name: "Use the app's own folder" }).click();
  await expect(section).toContainText('PDFs are saved to Invoices/2026');
});

test('SP without a 2026 folder: the app warns, refuses a non-year folder, then creates SP/2026 with the invoice', async ({ page }) => {
  await rm(join(STORAGE, 'SP', '2026'), { recursive: true });
  await page.goto('/settings');
  const section = page.getByTestId('drive-folder');
  await section.getByRole('button', { name: 'Choose folder' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'SP', exact: true }).click();
  await expect(section).toContainText("The app can't see a 2026 folder in SP");

  await section.getByRole('button', { name: 'Choose 2026 folder' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'SP/Paid', exact: true }).click();
  await expect(section).toContainText('"Paid" is not a year folder');

  const draft = await createAcmeDraft(page);
  await page.goto(`/invoices/${draft.id}`);
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByTestId('sent-note')).toBeVisible();
  const number = (await apiAs(page, 'GET', `/api/invoices/${draft.id}`)).number as string;
  expect((await readFile(join(STORAGE, 'SP', '2026', `invoice_acme-${number}.pdf`))).subarray(0, 5).toString()).toBe('%PDF-');

  await page.goto('/settings');
  await expect(section).toContainText('PDFs are saved to SP/2026');
  await expect(section).not.toContainText("can't see");
});
