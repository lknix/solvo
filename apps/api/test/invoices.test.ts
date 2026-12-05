import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { clients, invoices } from '../src/db/schema.ts';
import { agentHeaders, closeDb, db, makeApp, resetDb } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

const json = (body: unknown) => JSON.stringify(body);

async function acmeId() {
  const [c] = await db.select().from(clients).where(eq(clients.key, 'acme'));
  return c!.id;
}

async function createDraft(app: ReturnType<typeof makeApp>['app'], headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const res = await app.request('/api/invoices', {
    method: 'POST',
    headers,
    body: json({
      clientId: await acmeId(),
      issueDate: '2026-10-30',
      lines: [{ description: 'Software engineering and consulting services', amount: '10,000.00' }],
      ...extra,
    }),
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return res.json();
}

describe('POST /invoices', () => {
  it('creates a draft with rate, EUR total, provisional number and an event', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders('claude-code');
    const inv = await createDraft(app, headers);
    expect(inv).toMatchObject({
      status: 'draft',
      number: null,
      provisionalNumber: '010-2026',
      currency: 'USD',
      issueDate: '2026-10-30',
      dueDate: '2026-11-04',
      total: '10000.00',
      eurTotal: '8742.02', // 10000 / 1.1439
      origin: 'agent:claude-code',
    });
    expect(inv.rate.ecbRate).toBe('1.1439');
    const detail = await (await app.request(`/api/invoices/${inv.id}`, { headers })).json();
    expect(detail.events.map((e: { type: string; actor: string }) => [e.type, e.actor])).toEqual([['created', 'agent:claude-code']]);
    expect(detail.docData.legalNote).toContain('equals 8,742.02 EUR');
    expect(detail.docData.number).toBe('010-2026');
  });

  it('returns 422 no_ecb_rate for a weekend issue date and creates nothing', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const res = await app.request('/api/invoices', {
      method: 'POST',
      headers,
      body: json({ clientId: await acmeId(), issueDate: '2026-10-31', lines: [{ description: 'W', amount: '1' }] }),
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toEqual({ code: 'no_ecb_rate', message: 'No ECB rate published for USD on 2026-10-31' });
    expect(await db.select().from(invoices).where(eq(invoices.status, 'draft'))).toHaveLength(0);
  });

  it('refuses a draft for an inactive client or one without an address (422), creating nothing', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const acme = await acmeId();
    const cases: [Partial<typeof clients.$inferInsert>, string][] = [
      [{ active: false }, 'client_inactive'],
      [{ active: true, addressLines: [] }, 'client_no_address'],
    ];
    for (const [change, code] of cases) {
      await db.update(clients).set(change).where(eq(clients.id, acme));
      const res = await app.request('/api/invoices', {
        method: 'POST',
        headers,
        body: json({ clientId: acme, issueDate: '2026-10-30', lines: [{ description: 'x', amount: '1' }] }),
      });
      expect(res.status, code).toBe(422);
      expect((await res.json()).error.code).toBe(code);
    }
    expect(await db.select().from(invoices)).toHaveLength(9); // only the imported ones
  });

  it('rejects an invalid amount with 422 invalid_amount', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/invoices', {
      method: 'POST',
      headers: await agentHeaders(),
      body: json({ clientId: await acmeId(), lines: [{ description: 'W', amount: '1.000,00' }] }),
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('invalid_amount');
  });
});

describe('PATCH /invoices/:id', () => {
  it('refetches the rate when the exchange date changes and recomputes EUR', async () => {
    const { app, ecb } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    ecb.calls.length = 0;
    const res = await app.request(`/api/invoices/${inv.id}`, { method: 'PATCH', headers, body: json({ exchangeDate: '2026-10-29' }) });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(ecb.calls).toEqual(['USD 2026-10-29']);
    expect(updated.rate.ecbRate).toBe('1.1400');
    expect(updated.eurTotal).toBe('8771.93');
    expect(updated.eurTotal).not.toBe(inv.eurTotal);
  });

  it('moves derived dates along with the issue date', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    const updated = await (
      await app.request(`/api/invoices/${inv.id}`, { method: 'PATCH', headers, body: json({ issueDate: '2026-09-30' }) })
    ).json();
    expect(updated).toMatchObject({
      issueDate: '2026-09-30',
      completedDate: '2026-09-30',
      dueDate: '2026-10-05',
      exchangeDate: '2026-09-30',
      eurTotal: '8806.69',
    });
  });

  it('clears the rate when switching to EUR', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    const updated = await (
      await app.request(`/api/invoices/${inv.id}`, { method: 'PATCH', headers, body: json({ currency: 'EUR' }) })
    ).json();
    expect(updated.rate).toBeNull();
    expect(updated.eurTotal).toBe('10000.00');
  });

  it('leaves the draft unchanged when the new exchange date has no ECB rate (422)', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    const res = await app.request(`/api/invoices/${inv.id}`, { method: 'PATCH', headers, body: json({ exchangeDate: '2026-10-31' }) });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('no_ecb_rate');
    const after = await (await app.request(`/api/invoices/${inv.id}`, { headers })).json();
    expect(after.exchangeDate).toBe('2026-10-30');
    expect(after.eurTotal).toBe(inv.eurTotal);
  });

  it('records what changed in the event log', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders('claude-code');
    const inv = await createDraft(app, headers);
    await app.request(`/api/invoices/${inv.id}/lines`, {
      method: 'POST',
      headers,
      body: json({ description: 'Annual bonus', amount: '5000' }),
    });
    const detail = await (await app.request(`/api/invoices/${inv.id}`, { headers })).json();
    const last = detail.events.at(-1);
    expect(last).toMatchObject({ type: 'line_added', actor: 'agent:claude-code' });
    expect(last.diff.total).toEqual({ from: '10000.00', to: '15000.00' });
  });
});

describe('line endpoints', () => {
  it('adds, edits and removes lines, keeping totals right', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    let v = await (
      await app.request(`/api/invoices/${inv.id}/lines`, {
        method: 'POST',
        headers,
        body: json({ description: 'Annual bonus', amount: '5,000.00' }),
      })
    ).json();
    expect(v.total).toBe('15000.00');
    expect(v.lines).toHaveLength(2);
    const bonus = v.lines[1];
    v = await (
      await app.request(`/api/invoices/${inv.id}/lines/${bonus.id}`, { method: 'PATCH', headers, body: json({ amount: '2500' }) })
    ).json();
    expect(v.total).toBe('12500.00');
    v = await (await app.request(`/api/invoices/${inv.id}/lines/${bonus.id}`, { method: 'DELETE', headers })).json();
    expect(v.total).toBe('10000.00');
    const res = await app.request(`/api/invoices/${inv.id}/lines/${v.lines[0].id}`, { method: 'DELETE', headers });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('no_lines');
  });
});

describe('sent invoices are immutable', () => {
  it('returns 409 for every mutation on a sent invoice', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const [sent] = await db.select().from(invoices).where(eq(invoices.number, '009-2026'));
    const id = sent!.id;
    const attempts: [string, string, unknown?][] = [
      ['PATCH', `/api/invoices/${id}`, { issueDate: '2026-09-29' }],
      ['POST', `/api/invoices/${id}/lines`, { description: 'x', amount: '1' }],
      ['DELETE', `/api/invoices/${id}`],
    ];
    for (const [method, path, body] of attempts) {
      const res = await app.request(path, { method, headers, body: body ? json(body) : undefined });
      expect(res.status, `${method} ${path}`).toBe(409);
      expect((await res.json()).error.code).toBe('invoice_locked');
    }
  });
});

describe('GET /invoices', () => {
  it('lists the year newest first with stats', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    await createDraft(app, headers);
    const body = await (await app.request('/api/invoices?year=2026', { headers })).json();
    expect(body.invoices.map((i: { number: string | null; provisionalNumber: string | null }) => i.number ?? i.provisionalNumber)).toEqual([
      '010-2026',
      '009-2026',
      '008-2026',
      '007-2026',
      '006-2026',
      '005-2026',
      '004-2026',
      '003-2026',
      '002-2026',
      '001-2026',
    ]);
    expect(body.stats).toMatchObject({ sentEurTotal: '53299.88', sentCount: 9, draftCount: 1 });
  });

  it('filters by status', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    await createDraft(app, headers);
    const body = await (await app.request('/api/invoices?year=2026&status=draft', { headers })).json();
    expect(body.invoices).toHaveLength(1);
  });
});

describe('DELETE /invoices/:id', () => {
  it('deletes a draft', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    expect((await app.request(`/api/invoices/${inv.id}`, { method: 'DELETE', headers })).status).toBe(204);
    expect((await app.request(`/api/invoices/${inv.id}`, { headers })).status).toBe(404);
  });
});

describe('GET /invoices/:id/pdf', () => {
  it('returns a PDF', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const inv = await createDraft(app, headers);
    const res = await app.request(`/api/invoices/${inv.id}/pdf`, { headers });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });
});

describe('GET /rates', () => {
  it('previews a rate without side effects', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/rates?currency=USD&date=2026-09-30', { headers: await agentHeaders() });
    expect((await res.json()).ecbRate).toBe('1.1355');
  });
});
