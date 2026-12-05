// The scheduler runs hourly in production. Here the test calls it like Cloud Scheduler does, with the
// test environment's clock set to the moment being tested. Each test has its own schedule and amount.
import { expect, type Page, test } from '@playwright/test';
import { addDays, eur, isSlovenianWorkingDay, issueDateFor, ljubljana, nextIssueDate, rateFor } from '../support/rates.ts';
import { marker } from '../support/screen.ts';
import { ACCOUNTANT, APP, agent, inbox, OWNER, runScheduler } from '../support/world.ts';

test.describe.configure({ mode: 'serial' });

type Schedule = { id: string; name: string; line: string; amount: string };

async function newSchedule(id: string, amount: string, dayOfMonth = 30): Promise<Schedule> {
  const line = marker(id);
  const name = `${id} schedule ${line.split(' ')[1]}`;
  const res = await agent().post('/schedules', {
    name,
    clientId: await agent().clientId('acme'),
    currency: 'USD',
    dayOfMonth,
    lines: [{ description: line, amount }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id, name, line, amount };
}

const stop = (s: Schedule) => agent().patch(`/schedules/${s.id}`, { active: false });

/** This schedule's drafts (any status), as an agent sees them. */
async function draftsOf(s: Schedule): Promise<{ id: string; issueDate: string; total: string; status: string }[]> {
  const all = (await Promise.all(YEARS.map(async (y) => (await agent().get(`/invoices?year=${y}`)).body.invoices))).flat() as {
    id: string;
    issueDate: string;
    total: string;
    status: string;
    lines?: { description: string }[];
  }[];
  const mine = [];
  for (const inv of all) {
    const full = (await agent().get(`/invoices/${inv.id}`)).body;
    if (full.lines.some((l: { description: string }) => l.description === s.line)) mine.push(full);
  }
  return mine;
}

const readyMails = (s: Schedule, since: number) => inbox.all(OWNER, `Invoice ready for approval: Acme, Inc. – USD ${s.amount}`, since);

// Scenario dates come from the contract's calendar, always after today: a schedule made today never back-fills.
const FIRST = nextIssueDate(); // the next issue date for "day 30"
/** Years a scenario's drafts can fall in. */
const YEARS = [0, 1, 2, 3].map((n) => String(new Date().getUTCFullYear() + n));
/** The issue date of the month after FIRST's. */
const SECOND = nextIssueDate((d) => d.slice(0, 7) > FIRST.slice(0, 7));

test('SCHED-1 the draft appears on day 30 after the ECB publishes (16:30), not before @once', async () => {
  const s = await newSchedule('SCHED-1', '1,101.00');
  const since = Date.now();
  expect(await runScheduler(ljubljana(FIRST, '16:00'))).toBe(200);
  expect(await draftsOf(s), 'nothing before 16:30').toHaveLength(0);

  expect(await runScheduler(ljubljana(FIRST, '16:35'))).toBe(200);
  const [d] = await draftsOf(s);
  expect(d).toMatchObject({ issueDate: FIRST, total: '1101.00', status: 'draft' });
  expect((await agent().get(`/invoices/${d!.id}`)).body.eurTotal).toBe(eur('1,101.00', rateFor('USD', FIRST)).replace(/,/g, ''));
  expect(await readyMails(s, since)).toHaveLength(1);
  await stop(s);
});

test('SCHED-1 in February, day 30 means the last day, moved back from the weekend to Friday @once', async () => {
  // a February ahead whose last day is a weekend (2027: Sunday the 28th), with its January still ahead too
  const feb = nextIssueDate(
    (d, y, m) => m === 2 && d !== `${y}-02-${new Date(Date.UTC(y, 2, 0)).getUTCDate()}` && issueDateFor(y, 1) >= FIRST,
  );
  const year = Number(feb.slice(0, 4));
  const s = await newSchedule('SCHED-1b', '1,102.00');
  await runScheduler(ljubljana(feb, '17:00'));
  const dates = (await draftsOf(s)).map((d) => d.issueDate).sort();
  expect(dates, 'the last ECB working day of February').toContain(feb);
  expect(dates, 'January caught up on its own issue date').toContain(issueDateFor(year, 1));
  await stop(s);
});

test('SCHED-2 the owner gets an "Invoice ready" email with the amount, EUR and a working link @once', async ({ page }) => {
  const s = await newSchedule('SCHED-2', '1,103.00');
  const since = Date.now();
  await runScheduler(ljubljana(FIRST, '17:00'));
  const [mail] = await readyMails(s, since);
  expect(mail, 'ready email').toBeTruthy();
  expect(mail!.subject).toBe(`Invoice ready for approval: Acme, Inc. – USD 1,103.00 = EUR ${eur('1,103.00', rateFor('USD', FIRST))}`);
  const link = new RegExp(`${APP}/invoices/[0-9a-f-]{36}`).exec(mail!.text)?.[0];
  expect(link, 'link to the draft').toBeTruthy();
  await page.goto(link!);
  await expect(page.getByLabel('Description for line 1')).toHaveValue(s.line);
  await stop(s);
});

test('SCHED-3 and SCHED-9: many runs make one draft and one email, and never mail the accountant @once', async () => {
  const s = await newSchedule('SCHED-3', '1,104.00');
  const since = Date.now();
  for (let i = 0; i < 5; i++) expect(await runScheduler(ljubljana(FIRST, `1${7 + (i % 2)}:0${i}`))).toBe(200);
  expect(await draftsOf(s)).toHaveLength(1);
  expect(await readyMails(s, since)).toHaveLength(1);
  for (const to of [ACCOUNTANT.office, ACCOUNTANT.bookkeeper]) expect(await inbox.countAfterSettling(to, '', since, 500), to).toBe(0);
  await stop(s);
});

test('SCHED-4 a month missed while the app was down is created on the next run @once', async () => {
  const s = await newSchedule('SCHED-4', '1,105.00');
  await runScheduler(ljubljana(addDays(FIRST, 3), '10:00')); // the first run after the issue date
  expect((await draftsOf(s)).map((d) => d.issueDate)).toEqual([FIRST]);
  await stop(s);
});

test('SCHED-5 one reminder after 3 working days (weekend not counted), on a working day, in working hours @once', async () => {
  // an issue date ahead that is a Friday, followed by an ordinary Monday–Wednesday
  const fri = nextIssueDate(
    (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 5 && [3, 4, 5].every((n) => isSlovenianWorkingDay(addDays(d, n))),
  );
  const s = await newSchedule('SCHED-5', '1,106.00');
  await runScheduler(ljubljana(fri, '17:00')); // Friday: draft created
  const draft = (await draftsOf(s)).find((d) => d.issueDate === fri)!;
  expect(draft, 'Friday draft').toBeTruthy();
  const remindersFor = async (since: number) => (await inbox.all(OWNER, 'Reminder', since)).filter((m) => m.text.includes(draft.id));

  const since = Date.now();
  for (const [day, time] of [
    [addDays(fri, 1), '10:00'],
    [addDays(fri, 2), '10:00'], // weekend
    [addDays(fri, 3), '17:00'], // Monday: 1 working day
    [addDays(fri, 4), '17:00'], // Tuesday: 2
    [addDays(fri, 5), '07:00'], // Wednesday, before working hours
  ] as const) {
    await runScheduler(ljubljana(day, time));
    expect(await remindersFor(since), `no reminder yet at ${day} ${time}`).toHaveLength(0);
  }
  await runScheduler(ljubljana(addDays(fri, 5), '09:00')); // Wednesday: 3 working days
  expect(await remindersFor(since), 'reminder on Wednesday morning').toHaveLength(1);
  await runScheduler(ljubljana(addDays(fri, 5), '15:00'));
  await runScheduler(ljubljana(addDays(fri, 6), '09:00'));
  expect(await remindersFor(since), 'only one').toHaveLength(1);
  await stop(s);
});

test('SCHED-5 no reminder for a draft the owner already approved or deleted @once', async () => {
  const s = await newSchedule('SCHED-5b', '1,107.00');
  await runScheduler(ljubljana(FIRST, '17:00'));
  const [d] = await draftsOf(s);
  await agent().del(`/invoices/${d!.id}`);
  const since = Date.now();
  await runScheduler(ljubljana(addDays(FIRST, 7), '10:00'));
  expect((await inbox.all(OWNER, 'Reminder', since)).filter((m) => m.text.includes(d!.id))).toHaveLength(0);
  await stop(s);
});

async function editSchedule(page: Page, s: Schedule, change: (form: Page) => Promise<void>) {
  await page.goto('/schedules');
  const card = page
    .locator('div, section, article')
    .filter({ has: page.getByRole('heading', { name: s.name }) })
    .filter({ has: page.getByRole('button', { name: 'Edit' }) })
    .last();
  await card.getByRole('button', { name: 'Edit' }).click();
  await change(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: s.name })).toBeVisible();
}

test("SCHED-6 a new amount applies from the next draft; existing drafts don't change @once", async ({ page }) => {
  const s = await newSchedule('SCHED-6', '1,108.00');
  await runScheduler(ljubljana(FIRST, '17:00'));
  await editSchedule(page, s, async (p) => p.getByLabel('Amount for line 1').fill('2,208.00'));
  await expect(page.getByText('USD 2,208.00').filter({ visible: true }).first()).toBeVisible();

  await runScheduler(ljubljana(SECOND, '17:00'));
  const byDate = Object.fromEntries((await draftsOf(s)).map((d) => [d.issueDate, d.total]));
  expect(byDate).toEqual({ [FIRST]: '1108.00', [SECOND]: '2208.00' });
  await stop(s);
});

test('SCHED-7 a paused schedule creates nothing @once', async ({ page }) => {
  const s = await newSchedule('SCHED-7', '1,109.00');
  await editSchedule(page, s, async (p) => p.getByLabel('Active').uncheck());
  // the save has landed before the scheduler runs (the page shows Paused for other schedules too)
  const active = async () => (await agent().get('/schedules')).body.schedules.find((x: { id: string }) => x.id === s.id).active;
  await expect.poll(active).toBe(false);
  await runScheduler(ljubljana(FIRST, '17:00'));
  expect(await draftsOf(s)).toHaveLength(0);
});

test('SCHED-8 the scheduler call is refused without its secret @once', async () => {
  const s = await newSchedule('SCHED-8', '1,110.00');
  for (const secret of [null, 'wrong-secret']) {
    const status = await runScheduler(ljubljana(FIRST, '17:00'), secret);
    expect(status, `secret ${secret}`).toBeGreaterThanOrEqual(401);
    expect(status).toBeLessThanOrEqual(403);
  }
  expect(await draftsOf(s)).toHaveLength(0);
  await stop(s);
});

test('SCHED-11 a schedule can have several lines; its drafts carry all of them @once', async ({ page }) => {
  const line = marker('SCHED-11');
  const name = `SCHED-11 schedule ${line.split(' ')[1]}`;
  await page.goto('/schedules');
  await page.getByRole('button', { name: '+ New schedule' }).click();
  const form = page.getByTestId('schedule-form');
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Client').selectOption({ label: 'Acme, Inc.' });
  await form.getByLabel('Description for line 1').fill(line);
  await form.getByLabel('Amount for line 1').fill('1,111.00');
  await expect(form.getByRole('button', { name: 'Remove line 1' }), 'the last line stays').toBeDisabled();
  await form.getByRole('button', { name: '+ Add line' }).click();
  await form.getByLabel('Description for line 2').fill(`${line} extra`);
  await form.getByLabel('Amount for line 2').fill('2,222.00');
  await form.getByLabel('Currency').selectOption('USD');
  await form.getByRole('button', { name: 'Create schedule' }).click();
  await expect(page.getByTestId(`schedule-${name}`)).toContainText('USD 3,333.00');

  const s = { id: '', name, line, amount: '3,333.00' };
  s.id = (await agent().get('/schedules')).body.schedules.find((x: { name: string }) => x.name === name).id;
  await runScheduler(ljubljana(FIRST, '17:00'));
  const [d] = await draftsOf(s);
  expect(d).toMatchObject({ issueDate: FIRST, total: '3333.00' });
  expect((await agent().get(`/invoices/${d!.id}`)).body.lines.map((l: { amount: string }) => l.amount)).toEqual(['1111.00', '2222.00']);

  // removing a line applies from the next draft
  await editSchedule(page, s, async (p) => p.getByRole('button', { name: 'Remove line 2' }).click());
  await expect(page.getByTestId(`schedule-${name}`)).toContainText('USD 1,111.00');
  await stop(s);
});
