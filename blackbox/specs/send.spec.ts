import { expect, test } from '@playwright/test';
import { approveOnScreen, headingNumber, isPdf, marker, setAccountant } from '../support/screen.ts';
import { ACCOUNTANT, agent, drive, inbox, mailServer, OWNER } from '../support/world.ts';

const DAY = '2026-10-30';
const BOTH = `${ACCOUNTANT.office}, ${ACCOUNTANT.bookkeeper}`;

const newDraft = (id: string, extra: object = {}) =>
  agent().draft({ issueDate: DAY, lines: [{ description: marker(id), amount: '10,000.00' }], ...extra });

test('SEND-1, 2 and 3: approving numbers it, mails every accountant address once with the PDF, and stores it in Drive @phone', async ({
  page,
}) => {
  const draft = await newDraft('SEND-1');
  await page.goto(`/invoices/${draft.id}`);
  const provisional = await headingNumber(page);
  const since = Date.now();
  const number = await approveOnScreen(page);

  // SEND-1
  expect(number, 'gets the number it showed').toBe(provisional);
  await expect(page.getByText(/^Sent/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(ACCOUNTANT.bookkeeper).filter({ visible: true }).first(), 'says where it went').toBeVisible();

  // SEND-2
  for (const to of [ACCOUNTANT.office, ACCOUNTANT.bookkeeper]) {
    const mails = await inbox.all(to, `Račun ${number}`, since);
    expect(mails, to).toHaveLength(1);
    expect(mails[0]!.subject).toBe(`Račun ${number} – Ana Novak s.p.`);
    expect(mails[0]!.text).toContain(`v prilogi vam pošiljam račun ${number} za Acme, Inc., izdan 30. 10. 2026.`);
    expect(mails[0]!.text).toMatch(/Znesek: USD 10\.000,00 = EUR [\d.]+,\d\d \(referenčni tečaj ECB \d,\d+ na dan 30\. 10\. 2026\)\./);
    expect(mails[0]!.cc).toContain(OWNER);
    expect(mails[0]!.attachments.map((a) => a.name)).toEqual([`invoice_acme-${number}.pdf`]);
    expect(isPdf(mails[0]!.attachments[0]!.bytes)).toBe(true);
  }

  // SEND-3
  expect(drive.files()).toContain(`Invoices/2026/invoice_acme-${number}.pdf`);
  expect(isPdf(drive.read(`Invoices/2026/invoice_acme-${number}.pdf`))).toBe(true);
});

test('SEND-4 cancelling the confirmation changes nothing', async ({ page }) => {
  const draft = await newDraft('SEND-4');
  await page.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  const filesBefore = drive.files();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('provisional');
  expect(await inbox.countAfterSettling(ACCOUNTANT.office, 'Račun', since)).toBe(0);
  expect(drive.files()).toEqual(filesBefore);
});

test('SEND-5 an agent can never approve or send @once', async () => {
  const draft = await newDraft('SEND-5');
  const since = Date.now();
  const res = await agent().post(`/invoices/${draft.id}/approve`, { expectedUpdatedAt: draft.updatedAt });
  expect(res.status).toBe(403);
  expect((await agent().get(`/invoices/${draft.id}`)).body).toMatchObject({ status: 'draft', number: null });
  expect(await inbox.countAfterSettling(ACCOUNTANT.office, 'Račun', since)).toBe(0);
});

test('SEND-6 approving twice (two tabs) sends once, with one number and one file', async ({ page, context }) => {
  const draft = await newDraft('SEND-6');
  const other = await context.newPage();
  await page.goto(`/invoices/${draft.id}`);
  await other.goto(`/invoices/${draft.id}`);
  const since = Date.now();
  for (const p of [page, other]) await p.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await Promise.all([page, other].map((p) => p.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click()));
  await page.waitForTimeout(3_000); // let both requests finish
  await page.reload();
  await expect(page.getByText(/This invoice is final/)).toBeVisible({ timeout: 30_000 });
  const number = await headingNumber(page);

  expect(await inbox.countAfterSettling(ACCOUNTANT.office, `Račun ${number}`, since)).toBe(1);
  expect(drive.files().filter((f) => f.includes(`-${number}.pdf`))).toHaveLength(1);
});

test('SEND-7 two drafts approved at the same moment get consecutive numbers', async ({ page, context }) => {
  const [a, b] = [await newDraft('SEND-7a'), await newDraft('SEND-7b')];
  const other = await context.newPage();
  await page.goto(`/invoices/${a.id}`);
  await other.goto(`/invoices/${b.id}`);
  for (const p of [page, other]) await p.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await Promise.all([page, other].map((p) => p.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click()));
  for (const p of [page, other]) await expect(p.getByText(/This invoice is final/)).toBeVisible({ timeout: 30_000 });
  const numbers = [await headingNumber(page), await headingNumber(other)].map((n) => Number(n.slice(0, 3))).sort((x, y) => x - y);
  expect(numbers[1]! - numbers[0]!).toBe(1);
});

test('SEND-8 and SEND-9: when mail fails it keeps its number, and a retry asks the owner to check Sent first', async ({ page }) => {
  const draft = await newDraft('SEND-8');
  await page.goto(`/invoices/${draft.id}`);
  const provisional = await headingNumber(page);
  await mailServer.refuseAll();
  try {
    await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
    // the approval reports the mail failure (not to be confused with any other message on the page)
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: /mail|send|sent/i })
        .first(),
    ).toBeVisible({ timeout: 30_000 });
  } finally {
    await mailServer.restore();
  }
  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: provisional }).filter({ hasText: 'Failed' })).toBeVisible();

  await page.goto(`/invoices/${draft.id}`);
  expect(await headingNumber(page), 'keeps its number').toBe(provisional);
  const since = Date.now();
  await page
    .getByRole('button', { name: /Approve|Retry|Send/ })
    .first()
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Approve|Retry|Send/ })
    .click();
  await expect(
    page
      .getByText(/Sent folder/i)
      .filter({ visible: true })
      .first(),
    'asks to check Sent first',
  ).toBeVisible({ timeout: 30_000 });
  expect(await inbox.countAfterSettling(ACCOUNTANT.office, `Račun ${provisional}`, since), 'not resent without confirmation').toBe(0);
  expect(
    drive.files().filter((f) => f.includes(`-${provisional}.pdf`)),
    'stored once',
  ).toHaveLength(1);
});

test('SEND-10 without an accountant address approval is refused and nothing is numbered', async ({ page }) => {
  await setAccountant(page, '');
  try {
    const draft = await newDraft('SEND-10');
    await page.goto(`/invoices/${draft.id}`);
    await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog
        .getByText(/accountant/i)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    if (await dialog.getByRole('button', { name: 'Approve & send' }).isEnabled()) {
      await dialog.getByRole('button', { name: 'Approve & send' }).click();
      await expect(
        page
          .getByText(/accountant/i)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    }
    expect((await agent().get(`/invoices/${draft.id}`)).body).toMatchObject({ status: 'draft', number: null });
  } finally {
    await setAccountant(page, BOTH);
  }
});

test('SEND-11 with no payment account for the currency approval is refused with a reason', async ({ page }) => {
  const draft = await newDraft('SEND-11', { currency: 'CHF' });
  await page.goto(`/invoices/${draft.id}`);
  // refused up front (Approve disabled, reason shown) or when confirming
  const approve = page.getByRole('button', { name: 'Approve & send to accountant' });
  if (await approve.isEnabled()) {
    await approve.click();
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Approve & send' });
    if (await confirm.isEnabled()) await confirm.click();
  }
  await expect(
    page
      .getByText(/No payment account for CHF/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  expect((await agent().get(`/invoices/${draft.id}`)).body).toMatchObject({ status: 'draft', number: null });
});

test.fixme('SEND-12 without Google connected approval points to Settings', async () => {
  // Needs the deployed app's real Google mode; the local copy uses local mail and storage.
  // Covered by the API test in apps/api/test/approve.test.ts (SEND-12).
});

test("SEND-13 a sent invoice can't be changed, deleted or re-approved by anyone", async ({ page }) => {
  const draft = await newDraft('SEND-13');
  await page.goto(`/invoices/${draft.id}`);
  const number = await approveOnScreen(page);

  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Invoice date', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Amount for line 1')).toBeDisabled();
  await expect(page.getByRole('button', { name: /Approve|Delete|Add line/ })).toHaveCount(0);

  const sent = (await agent().get(`/invoices/${draft.id}`)).body;
  for (const [what, res] of [
    ['edit', await agent().patch(`/invoices/${draft.id}`, { issueDate: '2026-10-29' })],
    ['add line', await agent().post(`/invoices/${draft.id}/lines`, { description: 'x', amount: '1' })],
    ['edit line', await agent().patch(`/invoices/${draft.id}/lines/${sent.lines[0].id}`, { amount: '1' })],
    ['delete', await agent().del(`/invoices/${draft.id}`)],
  ] as const)
    expect(res.status, what).toBe(409);
  expect((await agent().get(`/invoices/${draft.id}`)).body).toMatchObject({ status: 'sent', number, total: '10000.00' });
});

test('SEND-14 before approving, the screen says exactly who gets it and where the PDF goes @phone', async ({ page }) => {
  const draft = await newDraft('SEND-14');
  await page.goto(`/invoices/${draft.id}`);
  const n = await headingNumber(page);
  const note = page.getByText(/On approval/);
  await expect(note).toContainText(ACCOUNTANT.office);
  await expect(note).toContainText(ACCOUNTANT.bookkeeper);
  await expect(note).toContainText(`invoice_acme-${n}.pdf`);
  await expect(note, 'the Drive folder it goes to').toContainText('Invoices/2026');
});
