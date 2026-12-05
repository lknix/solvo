import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { businessProfile, clients, googleConnection, invoices } from '../src/db/schema.ts';
import { agentHeaders, closeDb, db, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(async () => {
  await resetDb();
  await db.update(businessProfile).set({ accountantEmail: 'racunovodja@example.si', ccSelf: true });
});
afterAll(closeDb);

const json = (body: unknown) => JSON.stringify(body);

async function draft(app: ReturnType<typeof makeApp>['app'], issueDate = '2026-10-30') {
  const [c] = await db.select().from(clients).where(eq(clients.key, 'acme'));
  const res = await app.request('/api/invoices', {
    method: 'POST',
    headers: await agentHeaders(),
    body: json({ clientId: c!.id, issueDate, lines: [{ description: 'Software engineering and consulting services', amount: '10000' }] }),
  });
  return (await res.json()).id as string;
}

// approves the current version (as the web app does, passing the updatedAt it shows)
const approve = async (
  app: ReturnType<typeof makeApp>['app'],
  id: string,
  headers?: Record<string, string>,
  extra: Record<string, unknown> = {},
) => {
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
  return app.request(`/api/invoices/${id}/approve`, {
    method: 'POST',
    headers: headers ?? (await webHeaders()),
    body: JSON.stringify({ expectedUpdatedAt: row!.updatedAt.toISOString(), ...extra }),
  });
};

describe('POST /invoices/:id/approve', () => {
  it('numbers, stores and mails the invoice to the accountant', async () => {
    const { app, mail, storage } = makeApp();
    const id = await draft(app);
    const res = await approve(app, id);
    expect(res.status, await res.clone().text()).toBe(200);
    const inv = await res.json();
    expect(inv).toMatchObject({ status: 'sent', number: '010-2026', storageRef: 'mem://2026/invoice_acme-010-2026.pdf' });
    expect(storage.puts).toHaveLength(1);
    expect(new TextDecoder().decode(storage.puts[0]!.bytes.slice(0, 5))).toBe('%PDF-');
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0]!;
    expect(m.to).toBe('racunovodja@example.si');
    expect(m.cc).toBe('owner@example.com');
    expect(m.subject).toBe('Račun 010-2026 – Ana Novak s.p.');
    expect(m.text).toContain('v prilogi vam pošiljam račun 010-2026 za Acme, Inc., izdan 30. 10. 2026.');
    expect(m.text).toContain('Znesek: USD 10.000,00 = EUR 8.742,02 (referenčni tečaj ECB 1,1439 na dan 30. 10. 2026).');
    expect(m.attachments[0]!.filename).toBe('invoice_acme-010-2026.pdf');
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(row!.mailMessageId).toBe('msg-1');
  });

  it('mails every accountant address', async () => {
    await db.update(businessProfile).set({ accountantEmail: 'office@accountant.example, bookkeeper@accountant.example' });
    const { app, mail } = makeApp();
    const res = await approve(app, await draft(app));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(mail.sent[0]!.to).toBe('office@accountant.example, bookkeeper@accountant.example');
  });

  it("sends the owner's own email wording once they change it in Settings (and refuses an empty one)", async () => {
    const { app, mail } = makeApp();
    const headers = await webHeaders();
    const patch = (body: unknown) => app.request('/api/settings', { method: 'PATCH', headers, body: JSON.stringify(body) });
    expect((await patch({ accountantMailBody: '   ' })).status).toBe(400);
    const res = await patch({
      accountantMailSubject: 'Račun {številka}',
      accountantMailBody: 'Živjo, račun {številka} za {znesek} je v prilogi.',
    });
    expect((await res.json()).accountantMailBody).toBe('Živjo, račun {številka} za {znesek} je v prilogi.');
    await approve(app, await draft(app));
    expect(mail.sent[0]).toMatchObject({ subject: 'Račun 010-2026', text: 'Živjo, račun 010-2026 za USD 10.000,00 je v prilogi.' });
  });

  it('the final PDF carries the real number, not "(draft)"', async () => {
    const { app, storage } = makeApp();
    const id = await draft(app);
    await approve(app, id);
    const text = new TextDecoder('latin1').decode(storage.puts[0]!.bytes);
    expect(text).not.toContain('DRAFT');
  });

  it('refuses a second approval of a sent invoice without sending again (409)', async () => {
    const { app, mail } = makeApp();
    const id = await draft(app);
    await approve(app, id);
    const res = await approve(app, id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('already_sent');
    expect(mail.sent).toHaveLength(1);
  });

  it('resumes after a mail failure: same number, PDF stored once, mailed once after confirmation', async () => {
    const { app, mail, storage } = makeApp();
    const id = await draft(app);
    mail.failTimes(1);
    const first = await approve(app, id);
    expect(first.status).toBe(502);
    expect((await first.json()).error.code).toBe('send_failed');
    const [failed] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(failed).toMatchObject({ status: 'failed', number: '010-2026' });

    // a failed send may still have gone out, so a plain retry asks for confirmation
    expect((await (await approve(app, id)).json()).error.code).toBe('mail_outcome_unknown');
    const second = await approve(app, id, undefined, { confirmResend: true });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ status: 'sent', number: '010-2026' });
    expect(storage.puts).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  it('finishes sending an already numbered invoice even if the profile was emptied since (it prints its frozen copy)', async () => {
    const { app, mail } = makeApp();
    const id = await draft(app);
    mail.failTimes(1);
    expect((await approve(app, id)).status).toBe(502);
    await db.update(businessProfile).set({ vatId: '' });
    const retry = await approve(app, id, undefined, { confirmResend: true });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ status: 'sent', number: '010-2026' });
  });

  it('gives concurrent approvals of different drafts consecutive numbers', async () => {
    const { app } = makeApp();
    const a = await draft(app);
    const b = await draft(app);
    const headers = await webHeaders();
    const [ra, rb] = await Promise.all([approve(app, a, headers), approve(app, b, headers)]);
    const numbers = [(await ra.json()).number, (await rb.json()).number].sort();
    expect(numbers).toEqual(['010-2026', '011-2026']);
  });

  it('does not let an API token approve (403)', async () => {
    const { app, mail } = makeApp();
    const id = await draft(app);
    const res = await approve(app, id, await agentHeaders());
    expect(res.status).toBe(403);
    expect(mail.sent).toHaveLength(0);
  });

  it('requires an accountant email before approving (422, nothing numbered)', async () => {
    const { app } = makeApp();
    await db.update(businessProfile).set({ accountantEmail: null });
    const id = await draft(app);
    const res = await approve(app, id);
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('no_recipient');
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(row).toMatchObject({ status: 'draft', number: null });
  });

  it('requires the business details an invoice is issued under (422, says what is missing, nothing numbered)', async () => {
    const { app, mail } = makeApp();
    await db.update(businessProfile).set({ legalName: '', addressLines: ['  '], signatoryName: '' });
    const id = await draft(app);
    const res = await approve(app, id);
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error.code).toBe('profile_incomplete');
    expect(error.message).toContain('legal name, address, signatory');
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(row).toMatchObject({ status: 'draft', number: null });
    expect(mail.sent).toHaveLength(0);
  });

  it('deployed without Google connected: refuses before numbering, pointing to Settings (SEND-12)', async () => {
    const google = { mode: 'real' as const, oauth: { clientId: 'x', clientSecret: 'y', redirectUri: 'z' }, encKey: 'k' };
    const { app, mail, storage } = makeApp({ google });
    const id = await draft(app);
    const res = await approve(app, id);
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error).toMatchObject({ code: 'google_not_connected', message: expect.stringContaining('Settings') });
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(row).toMatchObject({ status: 'draft', number: null });
    expect(mail.sent).toHaveLength(0);
    expect(storage.puts).toHaveLength(0);

    // once connected, the same draft goes through
    await db.insert(googleConnection).values({ email: 'owner@example.com', scopes: 'drive.file gmail.send', refreshTokenEnc: 'x' });
    expect((await approve(app, id)).status).toBe(200);
  });

  it('refuses while another approval of the same invoice is in progress (409)', async () => {
    const { app, mail } = makeApp();
    const id = await draft(app);
    await db
      .update(invoices)
      .set({ status: 'sending', number: '010-2026', sendingSince: new Date('2026-10-30T15:59:00Z') })
      .where(eq(invoices.id, id)); // 1 min before deps.now()
    const res = await approve(app, id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('approval_in_progress');
    expect(mail.sent).toHaveLength(0);
  });

  it('logs approved and sent events', async () => {
    const { app } = makeApp();
    const id = await draft(app);
    await approve(app, id);
    const detail = await (await app.request(`/api/invoices/${id}`, { headers: await webHeaders() })).json();
    expect(detail.events.map((e: { type: string }) => e.type)).toEqual(['created', 'approved', 'stored', 'sent']);
  });
});
