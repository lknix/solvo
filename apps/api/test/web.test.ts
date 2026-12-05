import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { withWeb } from '../src/web.ts';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'web-dist-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Invoices</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'pdf.worker-abc123.mjs'), 'export {}');
  const api = new Hono().basePath('/api');
  api.get('/ping', (c) => c.json({ ok: true }));
  return withWeb(api, dir);
}

describe('withWeb (deployed single origin)', () => {
  it('serves the SPA shell at /', async () => {
    const res = await fixture().request('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>Invoices</title>');
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('serves hashed assets with a long cache', async () => {
    const res = await fixture().request('/assets/app-abc123.js');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('console.log(1)');
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it('serves .mjs modules as JavaScript (Chrome refuses module scripts with any other type)', async () => {
    const res = await fixture().request('/assets/pdf.worker-abc123.mjs');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  });

  it('falls back to index.html for client-side routes', async () => {
    const res = await fixture().request('/invoices/061102bd-a50e-4c96-b250-611c561b5c62');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>Invoices</title>');
  });

  it('leaves /api to the API, including its 404s', async () => {
    const app = fixture();
    expect(await (await app.request('/api/ping')).json()).toEqual({ ok: true });
    const missing = await app.request('/api/nope');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: { code: 'not_found', message: 'No route /api/nope' } });
  });

  it('404s a missing asset instead of returning the shell', async () => {
    const res = await fixture().request('/assets/missing.js');
    expect(res.status).toBe(404);
  });
});
