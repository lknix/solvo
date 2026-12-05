import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from '../support/global-setup.ts';
import { isPdf } from '../support/screen.ts';
import { FRESH_APP, freshDrive, inbox, STATE } from '../support/world.ts';

// A new install: the same production image on an empty database, as someone who has just deployed it
// sees it. The scenarios build on each other, in order: first look, a refused approval, then the first invoice.
// No retries: a retry would replay the group against an install that has already moved on.
test.describe.configure({ mode: 'serial', retries: 0 });

const SESSION = join(STATE, 'fresh-owner.json');
const ACCOUNTANT = 'books@fresh-accountant.test';
const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana' }).format(new Date()).slice(0, 4);

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: FRESH_APP, storageState: { cookies: [], origins: [] } });
  await signIn(page);
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await page.context().storageState({ path: SESSION });
  await page.close();
});

test.use({ baseURL: FRESH_APP, storageState: SESSION });

const checklist = (page: Page) => page.getByTestId('getting-started');

test('SETUP-1 a new install starts empty, and the home page lists what to set up before the first invoice @once', async ({ page }) => {
  await page.goto('/');
  await expect(checklist(page)).toBeVisible();
  for (const [step, where] of [
    ['Fill in your business details', '/settings'],
    ['Add the account clients pay into', '/settings'],
    ["Set your accountant's email", '/settings'],
    ['Add your first client', '/clients'],
  ]) {
    await expect(checklist(page).getByRole('link', { name: step! })).toHaveAttribute('href', where!);
  }
  await expect(page.getByText('No invoices this year yet.')).toBeVisible();
  await expect(page.getByText('No active schedule')).toBeVisible();
  // nothing from anyone else's business: no demo data
  for (const other of ['Acme', 'Ana Novak', 'Globex']) await expect(page.getByText(other)).toHaveCount(0);

  await checklist(page).getByRole('link', { name: 'Fill in your business details' }).click();
  await expect(page.getByTestId('business')).toContainText(
    'Needed before approving: legal name, short name, address, footer address, VAT ID, registration no., email, signatory.',
  );
});

test('SETUP-2 approving (or scheduling) before the business details are filled in is refused, saying what is missing @once', async ({
  page,
}) => {
  // the rest of the setup, through the screens the checklist links to
  await page.goto('/clients');
  await page.getByRole('button', { name: '+ Add client' }).click();
  const client = page.getByTestId('client-form');
  await client.getByLabel(/^Key/).fill('wayne');
  await client.getByLabel('Name', { exact: true }).fill('Wayne Enterprises');
  await client.getByLabel('Address').fill('1007 Mountain Drive\nGotham');
  await client.getByLabel('Default currency').selectOption('EUR');
  await client.getByLabel('Default line description').fill('Design work');
  await client.getByRole('button', { name: 'Save client' }).click();
  await expect(page.getByText('Wayne Enterprises')).toBeVisible();

  await page.goto('/settings');
  await page.getByRole('button', { name: '+ Add payment account' }).click();
  const accounts = page.getByTestId('payment-accounts');
  await accounts.getByLabel('Label').fill('Bank EUR');
  await accounts.getByLabel('Currency').selectOption('EUR');
  await accounts.getByLabel('Intro text').fill('Please pay to:');
  await accounts.getByLabel('Account holder').fill('Fresh Studio');
  await accounts.getByLabel('Account number / IBAN').fill('SI56 0000 0000 0000 000');
  await accounts.getByRole('button', { name: 'Add account' }).click();
  await expect(accounts).toContainText('Bank EUR');

  await page.getByLabel("Accountant's email").fill(ACCOUNTANT);
  await page.getByRole('button', { name: 'Save delivery settings' }).click();
  await expect(page.getByText('Delivery settings saved')).toBeVisible();

  await page.goto('/');
  await expect(checklist(page).getByRole('link')).toHaveText(['Fill in your business details']);

  // a schedule would mail its drafts to the business email, so it waits for the details too
  await page.goto('/schedules');
  await page.getByRole('button', { name: '+ New schedule' }).click();
  await expect(page.getByTestId('schedule-form')).toContainText('Fill in your business details in Settings first');
  await expect(page.getByTestId('schedule-form').getByRole('button', { name: 'Create schedule' })).toHaveCount(0);

  await page.goto('/');

  await page.getByRole('button', { name: '+ New invoice' }).click();
  await page.getByLabel('Client').selectOption({ label: 'Wayne Enterprises' });
  await page.getByLabel('Amount').fill('1,200.00');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('provisional');

  const since = Date.now();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByText(/Fill in your business details in Settings before approving/).first()).toBeVisible();
  await expect(
    page.getByText('legal name, short name, address, footer address, VAT ID, registration no., email, signatory', { exact: false }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('provisional');
  expect(await inbox.all(ACCOUNTANT, 'Račun', since)).toHaveLength(0);
  expect(freshDrive.files()).toEqual([]);
});

test('SETUP-3 and SCHED-10 once set up, the checklist goes away, a schedule can be created and the first invoice is 001 @once', async ({
  page,
}) => {
  await page.goto('/settings');
  const business = page.getByTestId('business');
  await business.getByLabel('Legal name').fill('Oblikovanje, Fresh Studio s.p.');
  await business.getByLabel('Short name').fill('Fresh Studio s.p.');
  await business.getByLabel('Email', { exact: true }).fill('owner@example.com');
  await business.getByLabel(/^Address/).fill('Prešernova 2\n4000 Kranj');
  await business.getByLabel('Footer address').fill('Prešernova 2, Kranj');
  await business.getByLabel('VAT ID').fill('SI87654321');
  await business.getByLabel('Registration no.').fill('7654321000');
  await business.getByLabel('Signatory').fill('Fresh Owner');
  await business.getByRole('button', { name: 'Save business profile' }).click();
  await expect(page.getByText('Business profile saved')).toBeVisible();
  await expect(business).not.toContainText('Needed before approving');

  await page.goto('/');
  await expect(page.getByRole('heading', { name: `Invoices · ${year}` })).toBeVisible();
  await expect(checklist(page)).toHaveCount(0);

  // SCHED-10
  await page.goto('/schedules');
  await page.getByRole('button', { name: '+ New schedule' }).click();
  const form = page.getByTestId('schedule-form');
  await form.getByLabel('Name').fill('Wayne monthly');
  await form.getByLabel('Client').selectOption({ label: 'Wayne Enterprises' });
  await expect(form.getByLabel('Description'), 'the client default line').toHaveValue('Design work');
  await expect(form.getByLabel('Currency'), "the client's currency").toHaveValue('EUR');
  await form.getByLabel('Amount').fill('2,000');
  await form.getByLabel('Day of month').fill('15');
  await form.getByRole('button', { name: 'Create schedule' }).click();
  const card = page.getByTestId('schedule-Wayne monthly');
  await expect(card).toContainText('EUR 2,000.00');
  await expect(card).toContainText('Day 15 of each month');
  await expect(card).toContainText(/Next: \d{4}\/\d{2}\/\d{2}/);

  // the draft refused in SETUP-2 can now go out, as the first invoice of the year
  await page.goto('/');
  await page.getByRole('row').filter({ hasText: 'EUR 1,200.00' }).getByRole('link').click();
  const since = Date.now();
  await page.getByRole('button', { name: 'Approve & send to accountant' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve & send' }).click();
  await expect(page.getByText(/This invoice is final/)).toBeVisible({ timeout: 30_000 });
  const number = `001-${year}`;
  await expect(page.getByRole('heading', { level: 1 })).toContainText(number);

  const mails = await inbox.all(ACCOUNTANT, `Račun ${number}`, since);
  expect(mails).toHaveLength(1);
  expect(mails[0]!.subject).toBe(`Račun ${number} – Fresh Studio s.p.`);
  expect(mails[0]!.text.trim()).toMatch(/Fresh Owner$/);
  expect(mails[0]!.attachments.map((a) => a.name)).toEqual([`invoice_wayne-${number}.pdf`]);
  expect(freshDrive.files()).toEqual([`Invoices/${year}/invoice_wayne-${number}.pdf`]);
  expect(isPdf(freshDrive.read(`Invoices/${year}/invoice_wayne-${number}.pdf`))).toBe(true);
});
