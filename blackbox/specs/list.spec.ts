import { expect, type Page, test } from '@playwright/test';
import { money } from '../support/rates.ts';
import { marker } from '../support/screen.ts';
import { agent } from '../support/world.ts';

type Row = { no: string; client: string; date: string; amount: string; eur: string; status: string };

async function rows(page: Page): Promise<Row[]> {
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  return table.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const c = [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim());
      return { no: c[0]!, client: c[1]!, date: c[2]!, amount: c[3]!, eur: c[4]!, status: c[5]! };
    }),
  );
}

const cents = (s: string) => BigInt(s.replace(/[^\d]/g, ''));

test('LIST-1 the list shows every invoice, open ones first, each group newest first, with numbers and status @phone', async ({ page }) => {
  await page.goto('/');
  const all = await rows(page);
  expect(all.length).toBeGreaterThanOrEqual(9);
  for (const r of all) {
    expect(r.no).toMatch(/\d{3}-\d{4}/);
    expect(r.date).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
    expect(r.amount).toMatch(/^(USD|EUR|GBP|CHF) [\d,]+\.\d{2}$/);
    expect(r.status).toMatch(/^(Draft|Sent|Send failed|Sending…)$/);
  }
  const open = all.filter((r) => r.status !== 'Sent');
  expect(all.slice(0, open.length), 'drafts and failed first').toEqual(open);
  for (const group of [open, all.filter((r) => r.status === 'Sent')]) {
    const dates = group.map((r) => r.date);
    expect(dates, 'newest first').toEqual([...dates].sort().reverse());
  }
});

test('LIST-2 the imported 2026 invoices 001–009 are Sent, with their original amounts, and are final', async ({ page }) => {
  await page.goto('/');
  const sent = (await rows(page)).filter((r) => /^00[1-9]-2026$/.test(r.no));
  expect(sent.map((r) => r.no).sort()).toEqual(['001', '002', '003', '004', '005', '006', '007', '008', '009'].map((n) => `${n}-2026`));
  expect(sent.every((r) => r.status === 'Sent')).toBe(true);
  expect(sent.find((r) => r.no === '003-2026')).toMatchObject({ date: '2026/03/31', amount: 'USD 9,750.00', eur: '8,479.74' });
  expect(sent.find((r) => r.no === '009-2026')).toMatchObject({ date: '2026/09/30', amount: 'USD 6,500.00', eur: '5,724.35' });

  await page.getByRole('link', { name: '003-2026' }).click();
  await expect(
    page
      .getByText(/can't be changed/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Approve|Delete/ })).toHaveCount(0);
  await expect(page.getByLabel('Amount for line 1')).toBeDisabled();
});

test('LIST-3 the year summary counts only sent invoices', async ({ page }) => {
  await agent().draft({ issueDate: '2026-10-30', lines: [{ description: marker('LIST-3'), amount: '777.00' }] }); // a draft must not count
  await page.goto('/');
  const sentRows = (await rows(page)).filter((r) => r.status === 'Sent' && r.no.endsWith('-2026'));
  const total = money(sentRows.reduce((sum, r) => sum + cents(r.eur), 0n));
  const summary = page.getByText(/Invoiced in 2026/).locator('xpath=ancestor::*[contains(., "Invoices sent")][1]');
  await expect(summary).toContainText(`EUR ${total}`);
  await expect(summary).toContainText(new RegExp(`Invoices sent\\s*${sentRows.length}(?!\\d)`));
});

test('LIST-4 a waiting draft stands out and leads to its review screen @phone', async ({ page }) => {
  const line = marker('LIST-4');
  const draft = await agent().draft({ issueDate: '2026-10-30', lines: [{ description: line, amount: '1,234.00' }] });
  await page.goto('/');
  const review = page.getByRole('link', { name: 'Review' }).and(page.locator(`[href="/invoices/${draft.id}"]`));
  await expect(review).toBeVisible();
  await review.click();
  await expect(page.getByLabel('Description for line 1')).toHaveValue(line);
});
