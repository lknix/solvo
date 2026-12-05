import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { approveOnScreen, downloadBytes, marker, pdfText, setAccountant } from '../support/screen.ts';
import { ACCOUNTANT, agent, drive, inbox, OWNER } from '../support/world.ts';

const DAY = '2026-10-30';
const BOTH = `${ACCOUNTANT.office}, ${ACCOUNTANT.bookkeeper}`;
const uniqueKey = (p: string) => `${p}${Math.random().toString(36).slice(2, 7)}`;

async function newClient(address: string[]) {
  const key = uniqueKey('acme');
  const res = await agent().post('/clients', {
    key,
    name: `Acme ${key}`,
    addressLines: address,
    defaultCurrency: 'USD',
    defaultLineDescription: 'Consulting',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; key: string; name: string };
}

// ---------- CLIENT ----------

test('CLIENT-1 a new client appears with its details; a duplicate key is refused', async ({ page }) => {
  const c = await newClient(['1 Test Road', 'London']);
  await page.goto('/clients');
  await expect(page.getByRole('heading', { name: c.name })).toBeVisible();
  await expect(page.getByText('1 Test Road').filter({ visible: true }).first()).toBeVisible();

  const dup = await agent().post('/clients', { key: c.key, name: 'Dup', addressLines: ['x'], defaultLineDescription: 'x' });
  expect(dup.status).toBe(409);
});

test('CLIENT-2 a new address is used by new drafts and never changes sent invoices', async ({ page }) => {
  const c = await newClient(['Old Street 1', 'Old Town']);
  const first = await agent().draft({ client: c.key, issueDate: DAY, lines: [{ description: marker('CLIENT-2a'), amount: '100' }] });
  await page.goto(`/invoices/${first.id}`);
  const sentNumber = await approveOnScreen(page);

  await agent().patch(`/clients/${c.id}`, { addressLines: ['New Avenue 2', 'New City'] });
  const second = await agent().draft({ client: c.key, issueDate: DAY, lines: [{ description: marker('CLIENT-2b'), amount: '100' }] });
  await page.goto(`/invoices/${second.id}`);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  expect((await pdfText(await downloadBytes(await download))).text).toContain('New Avenue 2');

  const stored = drive.files().find((f) => f.endsWith(`invoice_${c.key}-${sentNumber}.pdf`))!;
  const sentText = (await pdfText(drive.read(stored))).text;
  expect(sentText).toContain('Old Street 1');
  expect(sentText).not.toContain('New Avenue 2');
});

test('CLIENT-3 a deactivated client gets no new drafts, and its invoices stay', async ({ page }) => {
  const c = await newClient(['3 Gone Lane', 'Nowhere']);
  const d = await agent().draft({ client: c.key, issueDate: DAY, lines: [{ description: marker('CLIENT-3'), amount: '100' }] });
  await agent().patch(`/clients/${c.id}`, { active: false });
  const refused = await agent().post('/invoices', { clientId: c.id, issueDate: DAY, lines: [{ description: 'x', amount: '1' }] });
  expect(refused.status).toBeGreaterThanOrEqual(400);
  await page.goto('/');
  await expect(page.locator(`a[href="/invoices/${d.id}"]`).first()).toBeVisible();
});

// ---------- SET ----------

test('CLIENT-4 a client paid into its own account gets that account on its invoices @once', async ({ page }) => {
  const label = uniqueKey('Second USD ');
  const number = `US${Math.floor(Math.random() * 1e9)}`;
  await page.goto('/settings');
  await page.getByRole('button', { name: '+ Add payment account' }).click();
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('Currency').last().selectOption('USD');
  await page.getByLabel('Account holder').fill('ANA NOVAK S.P.');
  await page.getByLabel('Account number / IBAN').fill(number);
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText(label)).toBeVisible();

  const c = await newClient(['5 Pay Street', 'Austin, TX']);
  await page.goto('/clients');
  await page.getByTestId(`client-${c.key}`).getByRole('button', { name: 'Edit' }).click();
  const form = page.getByTestId('client-form');
  await form.getByLabel('Payment account').selectOption({ label: `${label} · USD` });
  await form.getByRole('button', { name: 'Save client' }).click();
  await expect(page.getByText('Client saved')).toBeVisible();

  const pdfOf = async (client: string) => {
    const d = await agent().draft({ client, issueDate: DAY, lines: [{ description: marker('CLIENT-4'), amount: '100' }] });
    await page.goto(`/invoices/${d.id}`);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PDF' }).click();
    return (await pdfText(await downloadBytes(await download))).text;
  };
  expect(await pdfOf(c.key), "the client's own account").toContain(number);
  expect(await pdfOf('acme'), 'other USD clients keep the default').not.toContain(number);
});

test('SET-1 several accountant addresses are saved and each one gets the invoice; a typo is refused', async ({ page }) => {
  const third = 'third@accountant.test';
  await setAccountant(page, ` ${ACCOUNTANT.office} ,${third} `);
  try {
    await page.reload();
    await expect(page.getByLabel("Accountant's email")).toHaveValue(new RegExp(`${ACCOUNTANT.office},\\s?${third}`));

    const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('SET-1'), amount: '100' }] });
    await page.goto(`/invoices/${d.id}`);
    const since = Date.now();
    const number = await approveOnScreen(page);
    for (const to of [ACCOUNTANT.office, third]) expect(await inbox.all(to, `Račun ${number}`, since), to).toHaveLength(1);
    expect(await inbox.all(ACCOUNTANT.bookkeeper, `Račun ${number}`, since), 'removed address gets nothing').toHaveLength(0);

    await page.goto('/settings');
    await page.getByLabel("Accountant's email").fill(`${ACCOUNTANT.office}, bookkeeper-at-accountant`);
    await page.getByRole('button', { name: 'Save delivery settings' }).click();
    await expect(page.getByText('Delivery settings saved')).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Accountant's email")).toHaveValue(new RegExp(third));
  } finally {
    await setAccountant(page, BOTH);
  }
});

test('SET-2 "send me a copy" decides whether the owner is in CC', async ({ page }) => {
  await setAccountant(page, BOTH, false);
  try {
    const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('SET-2'), amount: '100' }] });
    await page.goto(`/invoices/${d.id}`);
    const since = Date.now();
    const number = await approveOnScreen(page);
    const mail = await inbox.waitFor(ACCOUNTANT.office, `Račun ${number}`, since);
    expect(mail.cc).not.toContain(OWNER);
  } finally {
    await setAccountant(page, BOTH, true);
  }
});

test('SET-13 the owner edits the email in Settings and the next invoice goes out with their wording', async ({ page }) => {
  await page.goto('/settings');
  const subject = page.getByLabel('Email subject');
  const message = page.getByLabel('Email message');
  const [oldSubject, oldMessage] = [await subject.inputValue(), await message.inputValue()];
  expect(oldSubject, 'Slovenian by default, the business name filled in per mail').toBe('Račun {številka} – {podjetje}');
  try {
    await subject.fill('Račun {številka} (test)');
    await message.fill('Živjo,\n\nračun {številka} za {znesek} je v prilogi.\n\nAna');
    await page.getByRole('button', { name: 'Save delivery settings' }).click();
    await expect(page.getByText('Delivery settings saved')).toBeVisible();

    const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('SET-13'), amount: '1,234.50' }] });
    await page.goto(`/invoices/${d.id}`);
    const since = Date.now();
    const number = await approveOnScreen(page);
    const mail = await inbox.waitFor(ACCOUNTANT.office, `Račun ${number} (test)`, since);
    expect(mail.text.replace(/\r\n/g, '\n').trim()).toBe(`Živjo,\n\nračun ${number} za USD 1.234,50 je v prilogi.\n\nAna`);
  } finally {
    await page.goto('/settings');
    await page.getByLabel('Email subject').fill(oldSubject);
    await page.getByLabel('Email message').fill(oldMessage);
    await page.getByRole('button', { name: 'Save delivery settings' }).click();
    await expect(page.getByText('Delivery settings saved')).toBeVisible();
  }
});

test.fixme("SET-3 and SET-4 connecting Google (the owner's account only)", async () => {
  // Needs real Google consent, which can't be automated; the local copy runs without Google.
  // Covered by the API tests in apps/api/test/google-routes.test.ts (callback stores the token; another account is refused).
});

// Drive in the test environment is a folder on disk; the test arranges the owner's existing folders in it.
function arrangeDrive(folders: string[]) {
  rmSync(join(drive.root, 'SP'), { recursive: true, force: true });
  for (const f of folders) mkdirSync(join(drive.root, f), { recursive: true });
}

async function chooseFolder(page: Page, button: string, folder: string) {
  const section = page
    .locator('div, section')
    .filter({ has: page.getByRole('heading', { name: 'Drive folder' }) })
    .last();
  await section.getByRole('button', { name: button }).click();
  await page.getByRole('dialog').getByRole('button', { name: folder, exact: true }).click();
  return section;
}

test.describe('Drive folder', () => {
  test.afterEach(async ({ page }) => {
    await page.goto('/settings');
    const back = page.getByRole('button', { name: "Use the app's own folder" });
    if (await back.isVisible()) await back.click();
    rmSync(join(drive.root, 'SP'), { recursive: true, force: true });
  });

  test('SET-5 with SP chosen, approved PDFs land in SP/2026 next to the old ones', async ({ page }) => {
    arrangeDrive(['SP/2026', 'SP/Paid']);
    await page.goto('/settings');
    const section = await chooseFolder(page, 'Choose folder', 'SP');
    await expect(section).toContainText('SP/2026');
    const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('SET-5'), amount: '100' }] });
    await page.goto(`/invoices/${d.id}`);
    const number = await approveOnScreen(page);
    expect(drive.files()).toContain(`SP/2026/invoice_acme-${number}.pdf`);
  });

  test("SET-6 if this year's folder is missing, Settings says so and the app creates it once", async ({ page }) => {
    arrangeDrive(['SP/Paid']);
    await page.goto('/settings');
    const section = await chooseFolder(page, 'Choose folder', 'SP');
    await expect(section).toContainText(/can't see a 2026 folder/);
    for (const id of ['SET-6a', 'SET-6b']) {
      const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker(id), amount: '100' }] });
      await page.goto(`/invoices/${d.id}`);
      await approveOnScreen(page);
    }
    const yearFolders = drive
      .files()
      .filter((f) => f.startsWith('SP/'))
      .map((f) => f.split('/')[1]);
    expect(new Set(yearFolders)).toEqual(new Set(['2026']));
  });

  test('SET-7 a year folder as the main folder, or a non-year folder as the year, is refused', async ({ page }) => {
    arrangeDrive(['SP/2026', 'SP/Paid']);
    await page.goto('/settings');
    let section = await chooseFolder(page, 'Choose folder', 'SP/2026');
    await expect(section).toContainText(/is a year folder/);
    rmSync(join(drive.root, 'SP', '2026'), { recursive: true });
    await page.reload();
    section = await chooseFolder(page, 'Choose folder', 'SP');
    section = await chooseFolder(page, 'Choose 2026 folder', 'SP/Paid');
    await expect(section).toContainText(/not a year folder/);
  });

  test("SET-8 going back to the app's own folder", async ({ page }) => {
    arrangeDrive(['SP/2026']);
    await page.goto('/settings');
    const section = await chooseFolder(page, 'Choose folder', 'SP');
    await section.getByRole('button', { name: "Use the app's own folder" }).click();
    await expect(section).toContainText('Invoices/2026');
    const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('SET-8'), amount: '100' }] });
    await page.goto(`/invoices/${d.id}`);
    const number = await approveOnScreen(page);
    expect(drive.files()).toContain(`Invoices/2026/invoice_acme-${number}.pdf`);
  });
});

test('SET-9 and SET-10 a new token is shown once, works at once, and stops working when revoked', async ({ page }) => {
  const name = uniqueKey('set9-');
  await page.goto('/settings');
  await page.getByLabel('Token name').fill(name);
  await page.getByRole('button', { name: 'Create token' }).click();
  const token = (await page.getByText(/^inv_/).textContent())!.trim();
  expect((await agent(token).get('/invoices')).status).toBe(200);

  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  const row = page.getByRole('listitem').filter({ hasText: name });
  await row.getByRole('button', { name: 'Revoke' }).click();
  await expect(async () => expect((await agent(token).get('/invoices')).status).toBe(401)).toPass({ timeout: 5_000 });
});

test("SET-11 an agent can't change settings, the Drive folder or tokens @once", async () => {
  const a = agent();
  for (const [what, res] of [
    ['settings', await a.patch('/settings', { accountantEmail: 'evil@example.test' })],
    ['drive folder', await a.call('PUT', '/drive/folder', { id: 'SP' })],
    ['new token', await a.post('/tokens', { name: 'more' })],
    [
      'payment account',
      await a.post('/payment-accounts', { label: 'x', currency: 'EUR', intro: 'x', accountHolder: 'x', accountNumber: 'x' }),
    ],
  ] as const)
    expect(res.status, what).toBe(403);
});

test('SET-12 a GBP payment account can be added and corrected, and a GBP invoice then uses it @once', async ({ page }) => {
  const label = uniqueKey('Wise GBP ');
  await page.goto('/settings');
  await page.getByRole('button', { name: '+ Add payment account' }).click();
  await page.getByLabel('Label').fill(label);
  await page.getByLabel('Currency').last().selectOption('GBP');
  await page.getByLabel('Account holder').fill('ANA NOVAK S.P.');
  await page.getByLabel('Account number / IBAN').fill('GB00TEST12345678');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText(label)).toBeVisible();

  // a typo in the account number is fixed in place
  await page.getByRole('button', { name: `Edit ${label}` }).click();
  const form = page.getByTestId('payment-account-form');
  await expect(form.getByLabel('Account number / IBAN')).toHaveValue('GB00TEST12345678');
  await form.getByLabel('Account number / IBAN').fill('GB00TEST87654321');
  await form.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText('Payment account saved')).toBeVisible();
  await expect(page.getByTestId('payment-accounts')).toContainText('GB00TEST87654321');

  const d = await agent().draft({ issueDate: DAY, currency: 'GBP', lines: [{ description: marker('SET-12'), amount: '100' }] });
  await page.goto(`/invoices/${d.id}`);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  expect((await pdfText(await downloadBytes(await download))).text).toContain('GB00TEST87654321');
});
