import { eq, like } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { events, invoices, schedules } from '../src/db/schema.ts';
import { agentHeaders, closeDb, db, fakeEcb, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

const at = (iso: string) => () => new Date(iso);
const runCron = (app: ReturnType<typeof makeApp>['app']) =>
  app.request('/api/cron/run', { method: 'POST', headers: { 'X-Cron-Secret': 'cron-secret' } });

const scheduledDrafts = () => db.select().from(invoices).where(like(invoices.origin, 'schedule:%'));

describe('POST /cron/run', () => {
  it('takes its clock from X-Cron-Now in development, and refuses it when deployed', async () => {
    const headers = { 'X-Cron-Secret': 'cron-secret', 'X-Cron-Now': '2026-10-30T16:00:00Z' };
    const dev = makeApp({ now: at('2026-10-01T08:00:00Z') });
    const res = await dev.app.request('/api/cron/run', { method: 'POST', headers });
    expect((await res.json()).created).toHaveLength(1);

    const real = makeApp({ google: { mode: 'real', oauth: { clientId: 'x', clientSecret: 'y', redirectUri: 'z' }, encKey: 'k' } });
    const refused = await real.app.request('/api/cron/run', { method: 'POST', headers });
    expect(refused.status).toBe(403);
    expect(await scheduledDrafts()).toHaveLength(1);
  });

  it("creates the month's draft after 16:30 on the issue date and mails the owner", async () => {
    const { app, mail } = makeApp({ now: at('2026-10-30T16:00:00Z') }); // 17:00 in Ljubljana
    const res = await runCron(app);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.created).toHaveLength(1);
    const [d] = await scheduledDrafts();
    expect(d).toMatchObject({ status: 'draft', issueDate: '2026-10-30', period: '2026-10', total: '6500.00', eurTotal: '5682.31' });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe('owner@example.com');
    expect(mail.sent[0]!.subject).toBe('Invoice ready for approval: Acme, Inc. – USD 6,500.00 = EUR 5,682.31');
    expect(mail.sent[0]!.text).toContain(`http://localhost:5173/invoices/${d!.id}`);
  });

  it('is idempotent: a second run creates nothing and sends nothing', async () => {
    const { app, mail } = makeApp({ now: at('2026-10-30T16:00:00Z') });
    await runCron(app);
    const second = await (await runCron(app)).json();
    expect(second.created).toHaveLength(0);
    expect(await scheduledDrafts()).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  it('does nothing before 16:30 on the issue date', async () => {
    const { app, mail } = makeApp({ now: at('2026-10-30T09:00:00Z') }); // 10:00 local
    const body = await (await runCron(app)).json();
    expect(body.created).toHaveLength(0);
    expect(await scheduledDrafts()).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
  });

  it('skips silently while the ECB has not published (no draft, no mail, no error)', async () => {
    const empty = fakeEcb({});
    const { app, mail } = makeApp({ now: at('2026-10-30T16:00:00Z'), ecb: empty.fn });
    const res = await runCron(app);
    expect(res.status).toBe(200);
    expect((await res.json()).skipped).toEqual([{ schedule: 'Acme monthly', period: '2026-10', reason: 'no_ecb_rate' }]);
    expect(await scheduledDrafts()).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
  });

  it('catches up a missed month on a later day', async () => {
    const { app } = makeApp({ now: at('2026-11-02T08:00:00Z') });
    await runCron(app);
    const drafts = await scheduledDrafts();
    expect(drafts.map((d) => [d.period, d.issueDate])).toEqual([['2026-10', '2026-10-30']]);
  });

  it('does not recreate a period whose draft was deleted (deleting is a decision)', async () => {
    const { app } = makeApp({ now: at('2026-10-30T16:00:00Z') });
    await runCron(app);
    const [d] = await scheduledDrafts();
    await app.request(`/api/invoices/${d!.id}`, { method: 'DELETE', headers: await agentHeaders() });
    await runCron(app);
    expect(await scheduledDrafts()).toHaveLength(0);
  });

  it('sends one reminder after 3 working days (weekend not counted), in working hours', async () => {
    const created = makeApp({ now: at('2026-10-30T16:00:00Z') }); // Fri
    await runCron(created.app);
    const tuesday = makeApp({ now: at('2026-11-03T09:00:00Z') }); // 2 working days
    await runCron(tuesday.app);
    expect(tuesday.mail.sent.filter((m) => m.subject.startsWith('Reminder:'))).toHaveLength(0);
    const evening = makeApp({ now: at('2026-11-04T18:30:00Z') }); // Wed, 19:30: after hours
    await runCron(evening.app);
    expect(evening.mail.sent.filter((m) => m.subject.startsWith('Reminder:'))).toHaveLength(0);
    const later = makeApp({ now: at('2026-11-05T08:00:00Z') }); // Thu 09:00
    await runCron(later.app);
    await runCron(later.app);
    const reminders = later.mail.sent.filter((m) => m.subject.startsWith('Reminder:'));
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.subject).toBe('Reminder: invoice for Acme, Inc. is waiting for approval');
  });

  it('ignores inactive schedules', async () => {
    await db.update(schedules).set({ active: false });
    const { app } = makeApp({ now: at('2026-10-30T16:00:00Z') });
    await runCron(app);
    expect(await scheduledDrafts()).toHaveLength(0);
  });

  it('requires the cron secret', async () => {
    const { app } = makeApp();
    expect((await app.request('/api/cron/run', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/cron/run', { method: 'POST', headers: { 'X-Cron-Secret': 'wrong' } })).status).toBe(401);
  });

  it('logs created events by cron', async () => {
    const { app } = makeApp({ now: at('2026-10-30T16:00:00Z') });
    await runCron(app);
    const [d] = await scheduledDrafts();
    const ev = await db.select().from(events).where(eq(events.invoiceId, d!.id));
    expect(ev.map((e) => [e.type, e.actor])).toEqual([
      ['created', 'cron'],
      ['ready_mailed', 'cron'],
    ]);
  });
});

describe('schedules', () => {
  it('lists schedules with their next issue date', async () => {
    const { app } = makeApp({ now: at('2026-10-26T10:00:00Z') });
    const body = await (await app.request('/api/schedules', { headers: await agentHeaders() })).json();
    expect(body.schedules[0]).toMatchObject({
      name: 'Acme monthly',
      currency: 'USD',
      dayOfMonth: 30,
      nextIssueDate: '2026-10-30',
      clientName: 'Acme, Inc.',
    });
    expect(body.schedules[0].lines).toEqual([{ description: 'Software engineering and consulting services', amount: '6500.00' }]);
  });

  it('lets an agent change the amount from next run on', async () => {
    const { app } = makeApp({ now: at('2026-10-26T10:00:00Z') });
    const headers = await agentHeaders();
    const [s] = await db.select().from(schedules);
    const res = await app.request(`/api/schedules/${s!.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ lines: [{ description: 'Software engineering and consulting services', amount: '11,000' }] }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).lines[0].amount).toBe('11000.00');
  });

  it('rejects an invalid amount in schedule lines', async () => {
    const { app } = makeApp();
    const [s] = await db.select().from(schedules);
    const res = await app.request(`/api/schedules/${s!.id}`, {
      method: 'PATCH',
      headers: await webHeaders(),
      body: JSON.stringify({ lines: [{ description: 'x', amount: 'abc' }] }),
    });
    expect(res.status).toBe(422);
  });

  it('lets an agent create a schedule, with amounts normalised', async () => {
    const { app } = makeApp({ now: at('2026-10-26T10:00:00Z') });
    const headers = await agentHeaders();
    const [acme] = (await (await app.request('/api/clients', { headers })).json()).clients;
    const res = await app.request('/api/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Quarterly retainer',
        clientId: acme.id,
        currency: 'USD',
        dayOfMonth: 15,
        lines: [{ description: 'Retainer', amount: '2,500' }],
      }),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      name: 'Quarterly retainer',
      dayOfMonth: 15,
      nextIssueDate: '2026-11-13', // the 15th of November 2026 is a Sunday: the previous ECB business day
      lines: [{ description: 'Retainer', amount: '2500.00' }],
    });
  });

  it("next issue date skips this month when the schedule was created after this month's issue date", async () => {
    // Created on 31 Oct, after the 30 Oct issue date: the scheduler never back-fills October, so don't promise it.
    await db.update(schedules).set({ createdAt: new Date('2026-10-31T09:00:00Z') });
    const { app } = makeApp({ now: at('2026-10-31T10:00:00Z') });
    const body = await (await app.request('/api/schedules', { headers: await agentHeaders() })).json();
    expect(body.schedules[0].nextIssueDate).toBe('2026-11-30');
  });

  it('next issue date is null for an inactive schedule', async () => {
    await db.update(schedules).set({ active: false });
    const { app } = makeApp({ now: at('2026-10-26T10:00:00Z') });
    const body = await (await app.request('/api/schedules', { headers: await agentHeaders() })).json();
    expect(body.schedules[0].nextIssueDate).toBeNull();
  });

  it('next issue date moves to next month once this month exists', async () => {
    const { app } = makeApp({ now: at('2026-10-30T16:00:00Z') });
    await runCron(app);
    const body = await (await app.request('/api/schedules', { headers: await agentHeaders() })).json();
    expect(body.schedules[0].nextIssueDate).toBe('2026-11-30');
  });
});
