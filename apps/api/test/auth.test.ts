import { SignJWT } from 'jose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { apiTokens } from '../src/db/schema.ts';
import { agentHeaders, baseConfig, closeDb, db, JWT_SECRET, makeApp, resetDb, webJwt } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

describe('auth', () => {
  it('rejects requests without credentials (401)', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/me');
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('unauthenticated');
  });

  it('rejects a valid JWT for another email (403)', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/me', { headers: { Authorization: `Bearer ${await webJwt('mallory@example.com')}` } });
    expect(res.status).toBe(403);
  });

  it('accepts the allowlisted user as a web actor', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/me', { headers: { Authorization: `Bearer ${await webJwt()}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ actor: { kind: 'web', name: 'owner@example.com' } });
  });

  it('accepts an API token as an agent actor and records last use', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/me', { headers: await agentHeaders('claude-code') });
    expect(await res.json()).toEqual({ actor: { kind: 'agent', name: 'claude-code' } });
    const [tok] = await db.select().from(apiTokens);
    expect(tok!.lastUsedAt).not.toBeNull();
  });

  it('rejects a revoked token (401)', async () => {
    const { app } = makeApp();
    const headers = await agentHeaders();
    await db.update(apiTokens).set({ revokedAt: new Date() });
    expect((await app.request('/api/me', { headers })).status).toBe(401);
  });

  it('rejects a garbage bearer (401)', async () => {
    const { app } = makeApp();
    expect((await app.request('/api/me', { headers: { Authorization: 'Bearer nope' } })).status).toBe(401);
  });

  it('does not accept the cron secret outside /api/cron/run', async () => {
    const { app } = makeApp();
    expect((await app.request('/api/me', { headers: { 'X-Cron-Secret': 'cron-secret' } })).status).toBe(401);
  });

  it('serves the OpenAPI document without auth', async () => {
    const { app } = makeApp();
    const res = await app.request('/api/openapi.json');
    expect(res.status).toBe(200);
    expect((await res.json()).info.title).toBe('Solvo API');
  });
});

describe('auth hardening (review I6)', () => {
  const sign = (claims: Record<string, unknown>) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(JWT_SECRET));

  it('rejects a token that is not an authenticated-user session (wrong aud)', async () => {
    const { app } = makeApp();
    const token = await sign({ email: 'owner@example.com', aud: 'anon' });
    expect((await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it('when Google sign-in is required, refuses an email/password session for the right address', async () => {
    const { app } = makeApp({ config: { ...baseConfig, requireGoogleSignIn: true } });
    const email = await sign({
      email: 'owner@example.com',
      aud: 'authenticated',
      app_metadata: { provider: 'email', providers: ['email'] },
    });
    expect((await app.request('/api/me', { headers: { Authorization: `Bearer ${email}` } })).status).toBe(403);
    const google = await sign({
      email: 'owner@example.com',
      aud: 'authenticated',
      app_metadata: { provider: 'google', providers: ['google'] },
    });
    expect((await app.request('/api/me', { headers: { Authorization: `Bearer ${google}` } })).status).toBe(200);
  });
});
