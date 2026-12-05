import { DomainError } from '@invoices/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it, vi } from 'vitest';
import { onError } from '../src/errors.ts';

function appThrowing(err: Error) {
  const app = new Hono();
  app.get('/', () => {
    throw err;
  });
  app.onError(onError);
  return app;
}

describe('onError', () => {
  it('turns a domain error into its code, message and status', async () => {
    const res = await appThrowing(new DomainError('invalid_amount', 'Amount is ambiguous', 422)).request('/');
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: { code: 'invalid_amount', message: 'Amount is ambiguous' } });
  });

  it('keeps the status of an HTTP exception', async () => {
    const res = await appThrowing(new HTTPException(413, { message: 'Too large' })).request('/');
    expect(res.status).toBe(413);
    expect((await res.json()).error).toEqual({ code: 'http_error', message: 'Too large' });
  });

  it('hides anything unexpected behind a generic 500 and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await appThrowing(new Error('relation "invoices" does not exist at db.ts:42')).request('/');
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toMatch(/relation|db\.ts/);
    expect(JSON.parse(body).error).toEqual({ code: 'internal', message: 'Internal error' });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
