import { expect, test } from '@playwright/test';
import { addDays, eur, rateFor } from '../support/rates.ts';
import { addLine, approveOnScreen, headingNumber, marker } from '../support/screen.ts';
import { ACCOUNTANT, agent, inbox } from '../support/world.ts';

const DAY = '2026-10-30'; // an ECB working day (Friday)
const todayInLjubljana = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana' }).format(new Date());

test('DRAFT-1 a new invoice opens as a draft with the client defaults and a provisional number @phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '+ New invoice' }).click();
  const newDate = page.getByRole('textbox', { name: /^Invoice date/ }); // its name includes the hint below it
  await expect(newDate).toHaveValue(todayInLjubljana());
  await page.getByLabel('Client').selectOption({ label: 'Acme, Inc.' });
  await newDate.fill(DAY);
  const line = marker('DRAFT-1');
  await page.getByLabel('Description').fill(line);
  await page.getByLabel('Amount').fill('10,000.00');
  await page.getByRole('button', { name: 'Create draft' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toContainText('provisional');
  await expect(
    page
      .getByText(/^Draft/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Invoice date', exact: true })).toHaveValue(DAY);
  await expect(page.getByRole('textbox', { name: 'Due date', exact: true })).toHaveValue(addDays(DAY, 5));
  await expect(page.getByLabel('Currency')).toHaveValue('USD');
  await expect(page.getByLabel('Description for line 1')).toHaveValue(line);
  await expect(
    page
      .getByText(`EUR ${eur('10,000.00', rateFor('USD', DAY))}`)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

test("DRAFT-2 an agent's draft comes back with totals and a provisional number, and the owner sees it", async ({ page }) => {
  const line = marker('DRAFT-2');
  const res = await agent().post('/invoices', {
    clientId: await agent().clientId('acme'),
    issueDate: DAY,
    lines: [{ description: line, amount: '2,500.00' }],
  });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    total: '2500.00',
    eurTotal: eur('2,500.00', rateFor('USD', DAY)).replace(/,/g, ''),
    status: 'draft',
    number: null,
  });
  expect(res.body.provisionalNumber).toMatch(/^\d{3}-2026$/);
  expect(res.body.rate.ecbRate).toBe(rateFor('USD', DAY).replace(/0+$/, ''));

  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: 'USD 2,500.00' }).first()).toBeVisible();
});

test('DRAFT-3 adding, editing and removing lines updates totals, EUR and "What changed" @phone', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('DRAFT-3'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  const rate = rateFor('USD', DAY);

  await addLine(page, 'Annual bonus', '5,000');
  await expect(page.getByText('USD 15,000.00').filter({ visible: true }).first()).toBeVisible();
  await expect(
    page
      .getByText(`EUR ${eur('15,000.00', rate)}`)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const log = page.getByRole('list').filter({ hasText: 'Created' });
  await expect(log).toContainText('Line added');
  await expect(log).toContainText('owner@example.com');

  const amount = page.getByLabel('Amount for line 2');
  await amount.fill('4,000.50');
  await amount.blur();
  await expect(page.getByText('USD 14,000.50').filter({ visible: true }).first()).toBeVisible();

  // an agent changes it too; the owner sees the result and who did it
  const lines = (await agent().get(`/invoices/${draft.id}`)).body.lines;
  await agent().patch(`/invoices/${draft.id}/lines/${lines[1].id}`, { amount: '3,000' });
  await page.reload();
  await expect(page.getByText('USD 13,000.00').filter({ visible: true }).first()).toBeVisible();
  await expect(log).toContainText(/agent blackbox-agent/);

  await page.getByRole('button', { name: 'Remove line 2' }).click();
  await expect(page.getByText('USD 10,000.00').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByLabel('Description for line 2')).toHaveCount(0);
});

test('DRAFT-4 amounts are kept exactly to the cent, never rounded by floating point @once', async () => {
  const cases: [string[], string][] = [
    [['10,000.00'], '10000.00'],
    [['10000'], '10000.00'],
    [['10000.5'], '10000.50'],
    [['0.10', '0.20'], '0.30'],
    [['1,234,567.89', '0.01'], '1234567.90'],
  ];
  for (const [amounts, total] of cases) {
    const d = await agent().draft({ issueDate: DAY, lines: amounts.map((amount, i) => ({ description: `DRAFT-4 ${i}`, amount })) });
    expect(d.total, amounts.join(' + ')).toBe(total);
    await agent().del(`/invoices/${d.id}`);
  }
});

test('DRAFT-5 ambiguous or non-numeric amounts are refused with a reason @once', async () => {
  const before = (await agent().get('/invoices?status=draft')).body.invoices.length;
  for (const amount of ['1.000,00', 'abc', '', '-5']) {
    const res = await agent().post('/invoices', {
      clientId: await agent().clientId('acme'),
      issueDate: DAY,
      lines: [{ description: 'x', amount }],
    });
    expect(res.status, `"${amount}"`).toBeGreaterThanOrEqual(400);
    expect(res.status, `"${amount}"`).toBeLessThan(500);
    expect(res.body.error.message, `"${amount}"`).toMatch(/\w{4,}/);
  }
  expect((await agent().get('/invoices?status=draft')).body.invoices.length).toBe(before);
});

test('DRAFT-6 the other dates follow the invoice date, unless set by hand', async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('DRAFT-6'), amount: '100' }] });
  await page.goto(`/invoices/${draft.id}`);
  const newDay = '2026-10-29';
  await page.getByRole('textbox', { name: 'Invoice date', exact: true }).fill(newDay);
  await page.getByRole('textbox', { name: 'Invoice date', exact: true }).blur();
  await expect(page.getByRole('textbox', { name: 'Completed', exact: true })).toHaveValue(newDay);
  await expect(page.getByRole('textbox', { name: 'Due date', exact: true })).toHaveValue(addDays(newDay, 5));
  await expect(page.getByRole('textbox', { name: 'Exchange rate date', exact: true })).toHaveValue(newDay);

  const due = page.getByRole('textbox', { name: 'Due date', exact: true });
  await due.fill('2026-11-20');
  await due.blur();
  await page.getByRole('textbox', { name: 'Invoice date', exact: true }).fill('2026-10-28');
  await page.getByRole('textbox', { name: 'Invoice date', exact: true }).blur();
  await expect(page.getByRole('textbox', { name: 'Completed', exact: true })).toHaveValue('2026-10-28');
  await expect(page.getByRole('textbox', { name: 'Due date', exact: true }), 'set by hand, so it stays').toHaveValue('2026-11-20');
});

test('DRAFT-7 deleting a draft removes it and uses up no number', async ({ page }) => {
  const doomed = await agent().draft({ issueDate: DAY, lines: [{ description: marker('DRAFT-7 doomed'), amount: '1' }] });
  await page.goto(`/invoices/${doomed.id}`);
  const expected = await headingNumber(page);
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete draft' }).click();
  await expect(page.getByRole('heading', { name: /^Invoices/ })).toBeVisible();
  await expect(page.locator(`a[href="/invoices/${doomed.id}"]`)).toHaveCount(0);

  const kept = await agent().draft({ issueDate: DAY, lines: [{ description: marker('DRAFT-7 kept'), amount: '2' }] });
  await page.goto(`/invoices/${kept.id}`);
  expect(await approveOnScreen(page), 'no gap in the numbering').toBe(expected);
});

test("DRAFT-8 the owner never approves a version they didn't see", async ({ page }) => {
  const draft = await agent().draft({ issueDate: DAY, lines: [{ description: marker('DRAFT-8'), amount: '10,000.00' }] });
  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByText('USD 10,000.00').filter({ visible: true }).first()).toBeVisible();
  const number = await headingNumber(page);
  const since = Date.now();

  // while the owner looks at USD 10,000.00, an agent changes the amount
  const lines = (await agent().get(`/invoices/${draft.id}`)).body.lines;
  await agent().patch(`/invoices/${draft.id}/lines/${lines[0].id}`, { amount: '12,000' });

  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /changed/i })).toBeVisible();
  expect(await inbox.countAfterSettling(ACCOUNTANT.office, `Račun ${number}`, since), 'nothing was sent').toBe(0);
});

test("DRAFT-9 an inactive client or one without an address can't get a draft @once", async () => {
  for (const key of ['globex', 'initech']) {
    const res = await agent().post('/invoices', {
      clientId: await agent().clientId(key),
      issueDate: DAY,
      lines: [{ description: 'x', amount: '1' }],
    });
    expect(res.status, key).toBeGreaterThanOrEqual(400);
    expect(res.body.error.message, key).toMatch(/inactive|address/i);
  }
});
