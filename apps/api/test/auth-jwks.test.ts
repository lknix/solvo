// The deployed sign-in path: Supabase signs sessions with an asymmetric key (ES256) and publishes the public
// half at <SUPABASE_URL>/auth/v1/.well-known/jwks.json. A local server plays that part here.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALLOWED, baseConfig, closeDb, makeApp, resetDb } from './helpers.ts';

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let server: Server;
let supabaseUrl: string;
let projectKey: Key;
let otherKey: Key;
let jwksRequests = 0;

beforeAll(async () => {
  const project = await generateKeyPair('ES256');
  projectKey = project.privateKey;
  otherKey = (await generateKeyPair('ES256')).privateKey;
  const jwk: JWK = { ...(await exportJWK(project.publicKey)), kid: 'project-key', alg: 'ES256', use: 'sig' };
  server = createServer((req, res) => {
    if (req.url !== '/auth/v1/.well-known/jwks.json') return void res.writeHead(404).end();
    jwksRequests++;
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  supabaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await closeDb();
});
beforeEach(resetDb);

const app = (over: Partial<typeof baseConfig> = {}) =>
  makeApp({ config: { ...baseConfig, supabaseUrl, requireGoogleSignIn: true, ...over } }).app;

function session(key: Key, claims: Record<string, unknown> = {}, opts: { kid?: string; exp?: string } = {}) {
  return new SignJWT({ email: ALLOWED, aud: 'authenticated', app_metadata: { providers: ['google'] }, ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: opts.kid ?? 'project-key' })
    .setSubject('user-1')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(key);
}

const me = async (token: string, over?: Partial<typeof baseConfig>) =>
  app(over).request('/api/me', { headers: { Authorization: `Bearer ${token}` } });

describe('deployed sign-in (asymmetric Supabase sessions)', () => {
  it("accepts the owner's Google session signed with the project's key", async () => {
    const res = await me(await session(projectKey));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ actor: { kind: 'web', name: ALLOWED } });
  });

  it('fetches the public keys once and reuses them', async () => {
    const before = jwksRequests;
    await me(await session(projectKey));
    await me(await session(projectKey));
    expect(jwksRequests - before).toBeLessThanOrEqual(1);
  });

  it('rejects a session signed with any other key (401)', async () => {
    expect((await me(await session(otherKey))).status).toBe(401);
  });

  it('rejects an expired session (401)', async () => {
    expect((await me(await session(projectKey, {}, { exp: '-1m' }))).status).toBe(401);
  });

  it('rejects a token meant for another audience (401)', async () => {
    expect((await me(await session(projectKey, { aud: 'service_role' }))).status).toBe(401);
  });

  it('rejects a session whose header claims HS256 but is signed with the public key material (401)', async () => {
    // algorithm confusion: an attacker can't use the published key as an HMAC secret
    const forged = await new SignJWT({ email: ALLOWED, aud: 'authenticated', app_metadata: { providers: ['google'] } })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1h')
      .sign(
        new TextEncoder().encode(
          JSON.stringify((await fetch(`${supabaseUrl}/auth/v1/.well-known/jwks.json`).then((r) => r.json())).keys[0]),
        ),
      );
    expect((await me(forged)).status).toBe(401);
  });

  it("refuses another person's valid session (403)", async () => {
    expect((await me(await session(projectKey, { email: 'mallory@example.com' }))).status).toBe(403);
  });

  it('refuses an email sign-in for the owner address when Google is required (403)', async () => {
    expect((await me(await session(projectKey, { app_metadata: { providers: ['email'] } }))).status).toBe(403);
  });

  it('matches the owner address case-insensitively', async () => {
    expect((await me(await session(projectKey, { email: ALLOWED.toUpperCase() }))).status).toBe(200);
  });
});
