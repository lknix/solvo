import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../src/google/crypto.ts';
import { authUrl, DRIVE_FILE_SCOPE, exchangeCode, GOOGLE_SCOPES, tokenProvider } from '../src/google/oauth.ts';

const key = randomBytes(32).toString('base64');

describe('crypto', () => {
  it('round-trips a refresh token', () => {
    const c = encrypt('1//refresh-token', key);
    expect(c).not.toContain('refresh');
    expect(decrypt(c, key)).toBe('1//refresh-token');
  });
  it('produces different ciphertexts for the same input', () => {
    expect(encrypt('x', key)).not.toBe(encrypt('x', key));
  });
  it('rejects a tampered ciphertext', () => {
    const c = encrypt('secret', key);
    const bytes = Buffer.from(c, 'base64');
    bytes[bytes.length - 1]! ^= 1;
    expect(() => decrypt(bytes.toString('base64'), key)).toThrow();
  });
  it('rejects a key that is not 32 bytes', () => {
    expect(() => encrypt('x', Buffer.from('short').toString('base64'))).toThrow(/32 bytes/);
  });
});

describe('oauth', () => {
  const cfg = { clientId: 'cid', clientSecret: 'sec', redirectUri: 'http://localhost:8787/api/google/callback' };

  it('builds an offline consent URL with drive.file and gmail.send', () => {
    const url = new URL(authUrl(cfg, 'state123'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('state')).toBe('state123');
    expect(url.searchParams.get('scope')!.split(' ')).toEqual(GOOGLE_SCOPES);
    expect(GOOGLE_SCOPES).toContain('https://www.googleapis.com/auth/drive.file');
    expect(GOOGLE_SCOPES).toContain('https://www.googleapis.com/auth/gmail.send');
  });

  it('exchanges a code for a refresh token and the account email', async () => {
    const idPayload = Buffer.from(JSON.stringify({ email: 'owner@example.com' })).toString('base64url');
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({ refresh_token: 'r1', access_token: 'a1', expires_in: 3600, scope: 'x y', id_token: `h.${idPayload}.s` }),
      )) as unknown as typeof fetch;
    expect(await exchangeCode(cfg, 'code', fetchFn)).toEqual({ refreshToken: 'r1', email: 'owner@example.com', scopes: 'x y' });
  });

  it('caches access tokens until shortly before expiry', async () => {
    let calls = 0;
    let now = 1_000_000;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ access_token: `a${calls}`, expires_in: 3600 }));
    }) as unknown as typeof fetch;
    const get = tokenProvider(cfg, async () => 'r1', { fetchFn, clock: () => now });
    expect(await get()).toBe('a1');
    expect(await get()).toBe('a1');
    now += 3600_000;
    expect(await get()).toBe('a2');
    expect(calls).toBe(2);
  });

  it('can ask for a token narrowed to Drive only (the one handed to the browser)', async () => {
    const bodies: URLSearchParams[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => {
      bodies.push(init.body as URLSearchParams);
      return new Response(JSON.stringify({ access_token: 'd1', expires_in: 3600 }));
    }) as unknown as typeof fetch;
    await tokenProvider(cfg, async () => 'r1', { fetchFn, scope: DRIVE_FILE_SCOPE })();
    await tokenProvider(cfg, async () => 'r1', { fetchFn })();
    expect(bodies[0]!.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(bodies[1]!.has('scope')).toBe(false);
  });

  it('surfaces a revoked grant clearly', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as unknown as typeof fetch;
    const get = tokenProvider(cfg, async () => 'r1', { fetchFn });
    await expect(get()).rejects.toThrow(/reconnect Google in Settings/);
  });
});
