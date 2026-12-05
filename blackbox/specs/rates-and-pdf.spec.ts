import { expect, type Page, test } from '@playwright/test';
import { eur, rateFor } from '../support/rates.ts';
import { addLine, approveOnScreen, downloadBytes, isPdf, marker, pdfText } from '../support/screen.ts';
import { ACCOUNTANT, agent, drive, inbox } from '../support/world.ts';

const DAY = '2026-10-30';
const SATURDAY = '2026-10-31';

async function downloadPdf(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  return downloadBytes(await download);
}

// ---------- RATE ----------

test('RATE-1 the EUR box shows amount, ECB rate, its date, the calculation and the source @phone', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('RATE-1'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  const rate = rateFor('USD', DAY);
  const euros = eur('10,000.00', rate);
  await expect(page.getByText(`EUR ${euros}`).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(rate, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('on 2026/10/30').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(`10,000.00 ÷ ${rate} = ${euros}`)).toBeVisible();
  await expect(page.getByText(/rounded half-up/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'source' })).toHaveAttribute('href', /EXR\/D\.USD\.EUR/);
});

test('RATE-2 a weekend exchange date is refused clearly, and the old rate stays', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('RATE-2'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  await page.getByRole('textbox', { name: 'Exchange rate date', exact: true }).fill(SATURDAY);
  await page.getByRole('textbox', { name: 'Exchange rate date', exact: true }).blur();
  await expect(page.getByRole('alert').filter({ hasText: /No ECB rate/ })).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByText(`EUR ${eur('10,000.00', rateFor('USD', DAY))}`)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Exchange rate date', exact: true })).toHaveValue(DAY);
});

test("RATE-2 an agent can't create a draft on a day without an ECB rate @once", async () => {
  const res = await agent().post('/invoices', {
    clientId: await agent().clientId('acme'),
    issueDate: SATURDAY,
    lines: [{ description: 'x', amount: '1' }],
  });
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe('no_ecb_rate');
});

test('RATE-3 a EUR invoice shows and prints no conversion', async ({ page }) => {
  // a EUR invoice needs a EUR payment account to print; the owner adds one in Settings if there is none
  await page.goto('/settings');
  const accounts = page
    .locator('div, section')
    .filter({ has: page.getByRole('heading', { name: 'Payment accounts' }) })
    .last();
  if (!(await accounts.getByText('Wise EUR').count())) {
    await page.getByRole('button', { name: '+ Add payment account' }).click();
    await page.getByLabel('Label').fill('Wise EUR');
    await page.getByLabel('Currency').last().selectOption('EUR');
    await page.getByLabel('Account holder').fill('ANA NOVAK S.P.');
    await page.getByLabel('Account number / IBAN').fill('BE00 TEST 0000 0000');
    await page.getByRole('button', { name: 'Add account' }).click();
    await expect(page.getByText('Wise EUR').first()).toBeVisible();
  }
  const draft = await agent().draft({ issueDate: DAY, currency: 'EUR', lines: [{ description: marker('RATE-3'), amount: '1,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByText('EUR 1,000.00').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/÷|ECB reference rate/)).toHaveCount(0);
  const { text } = await pdfText(await downloadPdf(page));
  expect(text).not.toMatch(/conversion rate|ECB/);
});

test('RATE-4 the PDF states the same EUR amount as the screen', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('RATE-4'), amount: '12,345.67' }] });
  await page.goto(`/invoices/${draft.id}`);
  const euros = eur('12,345.67', rateFor('USD', DAY));
  await expect(page.getByText(`EUR ${euros}`).filter({ visible: true }).first()).toBeVisible();
  const { text } = await pdfText(await downloadPdf(page));
  expect(text).toContain(`${euros} EUR`);
});

// ---------- PDF ----------

test('PDF-1 the preview shows the invoice as it will be sent, marked as a draft @phone', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('PDF-1'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByText(/Preview failed|failed/i), 'no error in the preview').toHaveCount(0, { timeout: 15_000 });
  const firstPage = page.getByRole('img', { name: /Page 1/ });
  await expect(firstPage).toBeVisible({ timeout: 15_000 });
  await expect(firstPage).toHaveAccessibleName(/USD 10,000\.00/);
  await expect(firstPage).toHaveAccessibleName(/draft/i);
  const box = (await firstPage.boundingBox())!;
  expect(box.width).toBeGreaterThan(250);
  expect(box.height / box.width, 'US Letter proportions').toBeCloseTo(11 / 8.5, 1);
  await expect(page.getByRole('img', { name: /Page 2/ }), 'one page').toHaveCount(0);
});

test('PDF-2 the preview follows edits within seconds @phone', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('PDF-2'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByRole('img', { name: /Page 1/ })).toBeVisible({ timeout: 15_000 });
  await addLine(page, 'Annual bonus', '5,000');
  await expect(page.getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/Annual bonus/, { timeout: 5_000 });
  await expect(page.getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/USD 15,000\.00/);
});

test('PDF-3 "Download PDF" gives a real PDF of the invoice @phone', async ({ page }) => {
  const line = marker('PDF-3');
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: line, amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  const bytes = await downloadPdf(page);
  expect(isPdf(bytes)).toBe(true);
  const { pages, text } = await pdfText(bytes);
  expect(pages).toBe(1);
  expect(text).toContain(line);
  expect(text).toContain(draft.provisionalNumber);
});

test('PDF-4 and PDF-5 the sent PDF has the real number, no draft marks, and every part of the invoice', async ({ page }) => {
  const line = marker('PDF-4');
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: line, amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  const number = await approveOnScreen(page);
  const mail = await inbox.waitFor(ACCOUNTANT.office, `Račun ${number}`, since);
  const { pages, text } = await pdfText(mail.attachments[0]!.bytes);

  expect(pages).toBe(1);
  expect(text).toContain(`Invoice #${number}`);
  expect(text).not.toMatch(/draft/i);
  for (const part of [
    'Programiranje in svetovanje, Ana Novak s.p.',
    'Trubarjeva 1',
    'SI12345678', // business
    'Acme, Inc.',
    '1 Market Street',
    'San Francisco, CA 94105', // client
    '2026/10/30',
    '2026/11/04', // dates YYYY/MM/DD
    line,
    '10,000.00',
    'TOTAL',
    'USD', // lines and total
    'Wise',
    '000123456789', // payment account
    'Reverse Charge',
    `${eur('10,000.00', rateFor('USD', DAY))} EUR`, // legal note with EUR
    'Ana Novak',
    'CEO', // signature block
    '1234567000', // footer: registration no.
  ])
    expect(text, part).toContain(part);

  const stored = drive.files().find((f) => f.endsWith(`invoice_acme-${number}.pdf`))!;
  expect((await pdfText(drive.read(stored))).text).toContain(`Invoice #${number}`);
});
