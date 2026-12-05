// Google OAuth for the app's own Drive/Gmail access (separate from Supabase sign-in).
export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
];

export type OAuthConfig = { clientId: string; clientSecret: string; redirectUri: string };

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export function authUrl(cfg: OAuthConfig, state: string): string {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // always return a refresh token
    include_granted_scopes: 'true',
    state,
  }).toString();
  return u.toString();
}

export async function exchangeCode(cfg: OAuthConfig, code: string, fetchFn: typeof fetch = fetch) {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const body = (await res.json()) as { refresh_token?: string; scope?: string; id_token?: string; error?: string };
  if (!res.ok || !body.refresh_token) throw new Error(`Google token exchange failed: ${body.error ?? res.status}`);
  // The id_token comes straight from Google's token endpoint over TLS, so its claims can be read without re-verifying.
  const claims = JSON.parse(Buffer.from(body.id_token?.split('.')[1] ?? '', 'base64url').toString() || '{}') as { email?: string };
  return { refreshToken: body.refresh_token, email: claims.email ?? '', scopes: body.scope ?? '' };
}

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/**
 * Returns a function yielding a valid access token, refreshing a minute before expiry.
 * `scope` narrows the token to a subset of the granted scopes (e.g. Drive only, for the browser's Picker).
 */
export function tokenProvider(
  cfg: OAuthConfig,
  getRefreshToken: () => Promise<string>,
  opts: { fetchFn?: typeof fetch; clock?: () => number; scope?: string } = {},
) {
  const fetchFn = opts.fetchFn ?? fetch;
  const clock = opts.clock ?? Date.now;
  let cached: { token: string; expiresAt: number } | null = null;
  return async (): Promise<string> => {
    if (cached && clock() < cached.expiresAt - 60_000) return cached.token;
    const res = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: await getRefreshToken(),
        grant_type: 'refresh_token',
        ...(opts.scope ? { scope: opts.scope } : {}),
      }),
    });
    const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !body.access_token) {
      throw new Error(`Google access was revoked or expired (${body.error ?? res.status}): reconnect Google in Settings`);
    }
    cached = { token: body.access_token, expiresAt: clock() + (body.expires_in ?? 3600) * 1000 };
    return cached.token;
  };
}
