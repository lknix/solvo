import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { googleConnection } from '../src/db/schema.ts';
import { decrypt } from '../src/google/crypto.ts';
import { agentHeaders, closeDb, db, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

const encKey = randomBytes(32).toString('base64');
const idToken = (email: string) => `h.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.s`;

function googleApp(email = 'owner@example.com') {
  const fetchFn = (async () =>
    new Response(
      JSON.stringify({ refresh_token: 'refresh-1', scope: 'drive gmail', id_token: idToken(email) }),
    )) as unknown as typeof fetch;
  return makeApp({
    google: {
      mode: 'real',
      oauth: { clientId: 'cid', clientSecret: 'sec', redirectUri: 'http://localhost:8787/api/google/callback' },
      encKey,
      fetchFn,
    },
  });
}

async function connectUrlState(app: ReturnType<typeof makeApp>['app']) {
  const { url } = await (await app.request('/api/google/connect', { headers: await webHeaders() })).json();
  return new URL(url).searchParams.get('state')!;
}

describe('google connection', () => {
  it('reports dev mode and no connection by default', async () => {
    const { app } = makeApp();
    const body = await (await app.request('/api/google/status', { headers: await webHeaders() })).json();
    expect(body).toEqual({ mode: 'dev', configured: false, connected: false, email: null, connectedAt: null });
  });

  it('gives the web user a consent URL; agents get 403', async () => {
    const { app } = googleApp();
    const res = await app.request('/api/google/connect', { headers: await webHeaders() });
    expect((await res.json()).url).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect((await app.request('/api/google/connect', { headers: await agentHeaders() })).status).toBe(403);
  });

  it('stores the encrypted refresh token on a valid callback and redirects to settings', async () => {
    const { app } = googleApp();
    const state = await connectUrlState(app);
    const res = await app.request(`/api/google/callback?code=abc&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://localhost:5173/settings?google=connected');
    const [row] = await db.select().from(googleConnection);
    expect(row!.email).toBe('owner@example.com');
    expect(row!.refreshTokenEnc).not.toContain('refresh-1');
    expect(decrypt(row!.refreshTokenEnc, encKey)).toBe('refresh-1');
  });

  it('rejects a forged state', async () => {
    const { app } = googleApp();
    const res = await app.request('/api/google/callback?code=abc&state=forged.123');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://localhost:5173/settings?google=error&reason=invalid_state');
    expect(await db.select().from(googleConnection)).toHaveLength(0);
  });

  it('refuses to connect a different Google account', async () => {
    const { app } = googleApp('someone.else@gmail.com');
    const state = await connectUrlState(app);
    const res = await app.request(`/api/google/callback?code=abc&state=${encodeURIComponent(state)}`);
    expect(res.headers.get('location')).toBe('http://localhost:5173/settings?google=error&reason=wrong_account');
    expect(await db.select().from(googleConnection)).toHaveLength(0);
  });
});
