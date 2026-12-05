// Regression tests for the final-review findings (Important 1–5).

import { renderInvoicePdf } from '@invoices/invoice-doc/node';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { businessProfile, clients, invoices, paymentAccounts } from '../src/db/schema.ts';
import { agentHeaders, closeDb, db, fakeEcb, fakeMail, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(async () => {
  await resetDb();
  await db.update(businessProfile).set({ accountantEmail: 'racunovodja@example.si' });
});
afterAll(closeDb);

const json = (b: unknown) => JSON.stringify(b);

async function draft(app: ReturnType<typeof makeApp>['app'], issueDate = '2026-10-30') {
  const [c] = await db.select().from(clients).where(eq(clients.key, 'acme'));
  const res = await app.request('/api/invoices', {
    method: 'POST',
    headers: await agentHeaders(),
    body: json({ clientId: c!.id, issueDate, lines: [{ description: 'Work', amount: '10000' }] }),
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return res.json() as Promise<{ id: string; updatedAt: string }>;
}

const approve = async (
  app: ReturnType<typeof makeApp>['app'],
  inv: { id: string; updatedAt: string },
  extra: Record<string, unknown> = {},
) =>
  app.request(`/api/invoices/${inv.id}/approve`, {
    method: 'POST',
    headers: await webHeaders(),
    body: json({ expectedUpdatedAt: inv.updatedAt, ...extra }),
  });

describe('I1: an unknown mail outcome is never resent automatically', () => {
  it('refuses a plain retry after the mail call failed ambiguously, resends only on explicit confirmation', async () => {
    // the message is accepted (recorded) but the response is lost (throws)
    const mail = fakeMail();
    let lostOnce = true;
    const transport = {
      async send(m: Parameters<typeof mail.transport.send>[0]) {
        const r = await mail.transport.send(m);
        if (lostOnce) {
          lostOnce = false;
          throw new Error('socket hang up');
        }
        return r;
      },
    };
    const { app } = makeApp({ mail: transport });
    const inv = await draft(app);
    expect((await approve(app, inv)).status).toBe(502);
    expect(mail.sent).toHaveLength(1);

    const [failed] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    const retry = await approve(app, { id: inv.id, updatedAt: failed!.updatedAt.toISOString() });
    expect(retry.status).toBe(409);
    expect((await retry.json()).error.code).toBe('mail_outcome_unknown');
    expect(mail.sent).toHaveLength(1);

    const confirmed = await approve(app, { id: inv.id, updatedAt: failed!.updatedAt.toISOString() }, { confirmResend: true });
    expect(confirmed.status).toBe(200);
    expect(mail.sent).toHaveLength(2);
  });
});

describe('I2: no numbering into a past year without a counter', () => {
  it('refuses to approve a draft dated in a previous year (would reuse 001-2025)', async () => {
    const ecb = fakeEcb({ 'USD 2025-10-30': '1.0800' });
    const { app, mail } = makeApp({ ecb: ecb.fn });
    const inv = await draft(app, '2025-10-30');
    const res = await approve(app, inv);
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('no_counter_for_year');
    const [row] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    expect(row).toMatchObject({ status: 'draft', number: null });
    expect(mail.sent).toHaveLength(0);
  });
});

describe('I3: a sent invoice keeps the document it was issued with', () => {
  it('renders the issued PDF even after business and bank details change', async () => {
    const { app } = makeApp();
    const inv = await draft(app);
    expect((await approve(app, inv)).status).toBe(200);
    await db.update(businessProfile).set({ addressLines: ['New Street 1', '1000 Ljubljana'], vatId: 'SI00000000' });
    await db.update(paymentAccounts).set({ accountNumber: '9999999999' });

    const detail = await (await app.request(`/api/invoices/${inv.id}`, { headers: await webHeaders() })).json();
    expect(detail.docData.business.addressLines).toEqual(['Trubarjeva 1', '1000 Ljubljana']);
    expect(detail.docData.business.vatId).toBe('SI12345678');
    expect(detail.docData.payment.accountNumber).toBe('000123456789');
    const pdf = new Uint8Array(await (await app.request(`/api/invoices/${inv.id}/pdf`, { headers: await webHeaders() })).arrayBuffer());
    const fresh = await renderInvoicePdf(detail.docData);
    expect(pdf.length).toBe(fresh.length);
  });
});

describe('I4: approve acts only on what was reviewed', () => {
  it('returns 409 stale when the draft changed after it was loaded', async () => {
    const { app, mail } = makeApp();
    const inv = await draft(app);
    await app.request(`/api/invoices/${inv.id}/lines`, {
      method: 'POST',
      headers: await agentHeaders(),
      body: json({ description: 'Annual bonus', amount: '5000' }),
    });
    const res = await approve(app, inv); // inv.updatedAt is from before the bonus
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('stale');
    const [row] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
    expect(row).toMatchObject({ status: 'draft', number: null });
    expect(mail.sent).toHaveLength(0);
  });

  it('requires expectedUpdatedAt', async () => {
    const { app } = makeApp();
    const inv = await draft(app);
    const res = await app.request(`/api/invoices/${inv.id}/approve`, { method: 'POST', headers: await webHeaders(), body: json({}) });
    expect(res.status).toBe(400);
  });
});

describe('I5: the "ready" mail is retried and one schedule cannot abort the run', () => {
  it('sends the ready mail on a later run when it failed the first time', async () => {
    const at = () => new Date('2026-10-30T16:00:00Z');
    const mail = fakeMail();
    mail.failTimes(1);
    const first = makeApp({ now: at, mail: mail.transport });
    const r1 = await first.app.request('/api/cron/run', { method: 'POST', headers: { 'X-Cron-Secret': 'cron-secret' } });
    expect(r1.status).toBe(200);
    const body1 = await r1.json();
    expect(body1.created).toHaveLength(1);
    expect(body1.failed).toEqual([expect.objectContaining({ step: 'ready_mail' })]);
    expect(mail.sent).toHaveLength(0);

    await first.app.request('/api/cron/run', { method: 'POST', headers: { 'X-Cron-Secret': 'cron-secret' } });
    expect(mail.sent.filter((m) => m.subject.startsWith('Invoice ready'))).toHaveLength(1);
    await first.app.request('/api/cron/run', { method: 'POST', headers: { 'X-Cron-Secret': 'cron-secret' } });
    expect(mail.sent.filter((m) => m.subject.startsWith('Invoice ready'))).toHaveLength(1);
    expect(await db.select().from(invoices).where(like(invoices.origin, 'schedule:%'))).toHaveLength(1);
  });
});
