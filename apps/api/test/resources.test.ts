import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { agentHeaders, closeDb, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

const json = (body: unknown) => JSON.stringify(body);

describe('clients', () => {
  it('lists seeded clients for an agent', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/clients', { headers: await agentHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clients.map((c: { key: string }) => c.key).sort()).toEqual(['acme', 'globex', 'initech']);
  });

  it('creates a client and lists it', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const res = await app.request('/api/clients', {
      method: 'POST',
      headers,
      body: json({
        key: 'umbrella',
        name: 'Umbrella Ltd',
        addressLines: ['1 Road', 'London'],
        defaultCurrency: 'GBP',
        defaultLineDescription: 'Consulting',
      }),
    });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.legalNote).toContain('{eur}');
    const list = await (await app.request('/api/clients', { headers })).json();
    expect(list.clients.some((c: { key: string }) => c.key === 'umbrella')).toBe(true);
  });

  it('rejects a duplicate key with 409', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/clients', {
      method: 'POST',
      headers: await agentHeaders(),
      body: json({ key: 'acme', name: 'Dup', addressLines: [], defaultLineDescription: 'x' }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('duplicate_key');
  });

  it('patches a client address', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    const { clients } = await (await app.request('/api/clients', { headers })).json();
    const globex = clients.find((c: { key: string }) => c.key === 'globex');
    const res = await app.request(`/api/clients/${globex.id}`, {
      method: 'PATCH',
      headers,
      body: json({ addressLines: ['Globex d.o.o.', 'Ljubljana'], active: true }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).addressLines).toEqual(['Globex d.o.o.', 'Ljubljana']);
  });

  it('validates input with 400', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/clients', { method: 'POST', headers: await agentHeaders(), body: json({ key: 'Bad Key!' }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('invalid_request');
  });
});

describe('settings', () => {
  it('lets the web user read and update settings', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const res = await app.request('/api/settings', { method: 'PATCH', headers, body: json({ accountantEmail: 'racunovodja@example.si' }) });
    expect(res.status).toBe(200);
    const got = await (await app.request('/api/settings', { headers })).json();
    expect(got.accountantEmail).toBe('racunovodja@example.si');
    expect(got.vatId).toBe('SI12345678');
  });

  it('accepts several accountant addresses, comma-separated, and normalises them', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const res = await app.request('/api/settings', {
      method: 'PATCH',
      headers,
      body: json({ accountantEmail: ' office@accountant.example ,bookkeeper@accountant.example ' }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).accountantEmail).toBe('office@accountant.example, bookkeeper@accountant.example');
  });

  it('rejects a list with an invalid address (400)', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/settings', {
      method: 'PATCH',
      headers: await webHeaders(),
      body: json({ accountantEmail: 'office@accountant.example, not-an-email' }),
    });
    expect(res.status).toBe(400);
  });

  it('forbids agents from changing settings (403)', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/settings', {
      method: 'PATCH',
      headers: await agentHeaders(),
      body: json({ accountantEmail: 'evil@example.com' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('payment accounts', () => {
  it('lists the seeded Wise USD account and creates a EUR one', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const list = await (await app.request('/api/payment-accounts', { headers })).json();
    expect(list.paymentAccounts[0].currency).toBe('USD');
    const res = await app.request('/api/payment-accounts', {
      method: 'POST',
      headers,
      body: json({
        label: 'Wise EUR',
        currency: 'EUR',
        intro: 'Pay to:',
        accountHolder: 'ANA NOVAK S.P.',
        accountNumber: 'BE00 0000',
        bic: 'TRWIBEB1',
      }),
    });
    expect(res.status).toBe(201);
  });
  it('updates an account and says when it does not exist', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const [acct] = (await (await app.request('/api/payment-accounts', { headers })).json()).paymentAccounts;
    const res = await app.request(`/api/payment-accounts/${acct.id}`, {
      method: 'PATCH',
      headers,
      body: json({ label: 'Wise USD (main)' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: acct.id, label: 'Wise USD (main)', currency: 'USD' });
    const missing = await app.request('/api/payment-accounts/00000000-0000-0000-0000-000000000000', {
      method: 'PATCH',
      headers,
      body: json({ label: 'x' }),
    });
    expect(missing.status).toBe(404);
  });

  it('is managed only from a web session, never by an agent', async () => {
    const { app } = makeApp();
    const [acct] = (await (await app.request('/api/payment-accounts', { headers: await webHeaders() })).json()).paymentAccounts;
    const res = await app.request(`/api/payment-accounts/${acct.id}`, {
      method: 'PATCH',
      headers: await agentHeaders(),
      body: json({ accountNumber: '000' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('tokens', () => {
  it('creates a token once (plaintext) and lists it without the secret', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const res = await app.request('/api/tokens', { method: 'POST', headers, body: json({ name: 'laptop' }) });
    expect(res.status).toBe(201);
    const { token, id } = await res.json();
    expect(token).toMatch(/^inv_/);
    const list = await (await app.request('/api/tokens', { headers })).json();
    expect(list.tokens.find((t: { id: string }) => t.id === id)).toMatchObject({ name: 'laptop', revokedAt: null });
    expect(JSON.stringify(list)).not.toContain(token);
  });

  it('revokes a token so it stops working', async () => {
    const { app } = makeApp();
    const headers = await webHeaders();
    const { token, id } = await (await app.request('/api/tokens', { method: 'POST', headers, body: json({ name: 'x' }) })).json();
    expect((await app.request(`/api/tokens/${id}`, { method: 'DELETE', headers })).status).toBe(204);
    expect((await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it('forbids agents from minting tokens (403)', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/tokens', { method: 'POST', headers: await agentHeaders(), body: json({ name: 'more' }) });
    expect(res.status).toBe(403);
  });
});
