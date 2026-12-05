// The deployed scheduler: Cloud Scheduler calls /api/cron/run with a Google-signed ID token for its own
// service account. A local server stands in for Google's published signing keys.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { baseConfig, closeDb, makeApp, resetDb } from './helpers.ts';

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const INVOKER = 'invoices-scheduler@project.iam.gserviceaccount.com';
const AUDIENCE = 'https://invoices-123.europe-west1.run.app';
let server: Server;
let certsUrl: string;
let googleKey: Key;
let otherKey: Key;

beforeAll(async () => {
  const google = await generateKeyPair('RS256');
  googleKey = google.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk: JWK = { ...(await exportJWK(google.publicKey)), kid: 'google-key', alg: 'RS256', use: 'sig' };
  server = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] })));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  certsUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/certs`;
});
afterAll(async () => {
  server.close();
  await closeDb();
});
beforeEach(resetDb);

const deployed = { ...baseConfig, cronSecret: undefined, cronInvoker: INVOKER, cronAudience: AUDIENCE };

function idToken(key: Key, claims: Record<string, unknown> = {}) {
  return new SignJWT({ email: INVOKER, email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-key' })
    .setIssuer('https://accounts.google.com')
    .setAudience(AUDIENCE)
    .setSubject('1234567890')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

const run = async (token: string | null, config: typeof baseConfig = { ...deployed, googleCertsUrl: certsUrl }) =>
  makeApp({ config }).app.request('/api/cron/run', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

describe('deployed scheduler (Google-signed token)', () => {
  it("runs for the scheduler's own service account", async () => {
    const res = await run(await idToken(googleKey));
    expect(res.status).toBe(200);
  });

  it.each([
    ['another service account', { email: 'someone@project.iam.gserviceaccount.com' }],
    ['an unverified email', { email_verified: false }],
    ['another audience', { aud: 'https://evil.example' }],
    ['another issuer', { iss: 'https://evil.example' }],
  ])('is refused for %s', async (_what, claims) => {
    const token = await new SignJWT({ email: INVOKER, email_verified: true, iss: 'https://accounts.google.com', aud: AUDIENCE, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-key' })
      .setExpirationTime('1h')
      .sign(googleKey);
    expect((await run(token)).status).toBe(401);
  });

  it("is refused when not signed by Google's key", async () => {
    expect((await run(await idToken(otherKey))).status).toBe(401);
  });

  it('is refused without a token, and the shared secret is not accepted when none is configured', async () => {
    expect((await run(null)).status).toBe(401);
    const res = await makeApp({ config: { ...deployed, googleCertsUrl: certsUrl } }).app.request('/api/cron/run', {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'cron-secret' },
    });
    expect(res.status).toBe(401);
  });

  it('ignores scheduler tokens when no scheduler identity is configured', async () => {
    expect((await run(await idToken(googleKey), { ...baseConfig, googleCertsUrl: certsUrl })).status).toBe(401);
  });

  it('a scheduler token is good for the cron route only', async () => {
    const res = await makeApp({ config: { ...deployed, googleCertsUrl: certsUrl } }).app.request('/api/me', {
      headers: { Authorization: `Bearer ${await idToken(googleKey)}` },
    });
    expect(res.status).toBe(401);
  });
});
