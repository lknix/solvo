// Things the owner does on screen, written only in terms of what the screen shows (labels, buttons, text).
import { type Download, expect, type Page } from '@playwright/test';

/** Text of a PDF (from a download, an attachment or Drive), page by page, as a reader would see it. */
export async function pdfText(bytes: Buffer): Promise<{ pages: number; text: string }> {
  // pdf.js only as a PDF reader (like any viewer); it's not part of what is being tested here
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const parts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    parts.push((await page.getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  return { pages: doc.numPages, text: parts.join('\n').replace(/[ \t]+/g, ' ') };
}

export const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString('latin1') === '%PDF-';

export async function downloadBytes(download: Download): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of await download.createReadStream()) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** The invoice number in the review screen's heading, e.g. "012-2026". */
export async function headingNumber(page: Page): Promise<string> {
  const h = await page.getByRole('heading', { level: 1 }).textContent();
  return /\d{3}-\d{4}/.exec(h ?? '')![0];
}

/** Approve from the review screen and confirm; returns the invoice number once it shows as sent. */
export async function approveOnScreen(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByText(/This invoice is final/)).toBeVisible({ timeout: 30_000 });
  return headingNumber(page);
}

/** Saves the accountant address(es) in Settings → Delivery. */
export async function setAccountant(page: Page, addresses: string, cc = true) {
  await page.goto('/settings');
  await page.getByLabel("Accountant's email").fill(addresses);
  const box = page.getByRole('checkbox', { name: /Send me a copy/ });
  if ((await box.isChecked()) !== cc) await box.setChecked(cc);
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toBeVisible();
}

/** Adds a line on the review screen. */
export async function addLine(page: Page, description: string, amount: string) {
  await page.getByRole('button', { name: '+ Add line' }).click();
  await page.getByLabel('New line description').fill(description);
  await page.getByLabel('New line amount').fill(amount);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

/** Unique text to recognise this test's invoices, mails and files. */
export const marker = (id: string) => `${id} ${Math.random().toString(36).slice(2, 7)}`;
