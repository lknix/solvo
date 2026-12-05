import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { requireWeb } from '../auth.ts';
import type { Env } from '../context.ts';
import { googleConnection } from '../db/schema.ts';
import { ApiError } from '../errors.ts';
import { encrypt } from '../google/crypto.ts';
import { authUrl, exchangeCode } from '../google/oauth.ts';
import { errorResponses, jsonOk } from '../schemas.ts';
import { router } from './util.ts';

const STATE_TTL_MS = 10 * 60_000;

// state = nonce.timestamp.hmac — lets the unauthenticated callback trust it came from our connect step.
function signState(secret: string, now: number): string {
  const body = `${randomBytes(12).toString('base64url')}.${now}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

function verifyState(secret: string, state: string, now: number): boolean {
  const parts = state.split('.');
  if (parts.length !== 3) return false;
  const body = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(createHmac('sha256', secret).update(body).digest('base64url'));
  const given = Buffer.from(parts[2]!);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return now - Number(parts[1]) < STATE_TTL_MS;
}

function googleOrThrow(c: Context<Env>) {
  const g = c.var.deps.google;
  if (g?.mode !== 'real') throw new ApiError('google_not_configured', 'Google is not configured (GOOGLE_MODE=dev)', 422);
  return g;
}

export const googleRouter = router();
googleRouter.use('/google/status', requireWeb);
googleRouter.use('/google/connect', requireWeb);

googleRouter
  .openapi(
    createRoute({
      method: 'get',
      path: '/google/status',
      tags: ['Settings'],
      summary: 'Google Drive/Gmail connection status (web session only)',
      responses: {
        200: jsonOk(
          z.object({
            mode: z.enum(['dev', 'real']),
            configured: z.boolean(),
            connected: z.boolean(),
            email: z.string().nullable(),
            connectedAt: z.string().nullable(),
          }),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const [row] = await c.var.deps.db.select().from(googleConnection);
      const g = c.var.deps.google;
      return c.json(
        {
          mode: g?.mode ?? 'dev',
          configured: Boolean(g && g.mode === 'real' && g.oauth.clientId),
          connected: Boolean(row),
          email: row?.email ?? null,
          connectedAt: row?.connectedAt.toISOString() ?? null,
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/google/connect',
      tags: ['Settings'],
      summary: 'Start connecting Google: returns the consent URL to open in the browser',
      responses: { 200: jsonOk(z.object({ url: z.string() })), ...errorResponses },
    }),
    async (c) => {
      const g = googleOrThrow(c);
      return c.json({ url: authUrl(g.oauth, signState(c.var.deps.config.jwtSecret, c.var.deps.now().getTime())) }, 200);
    },
  );

// Google redirects the browser here; authenticated by the signed state, not a bearer token.
export async function googleCallback(c: Context<Env>) {
  const { deps } = c.var;
  const back = (q: string) => c.redirect(`${deps.config.appUrl}/settings?${q}`, 302);
  const g = deps.google;
  if (g?.mode !== 'real') return back('google=error&reason=not_configured');
  const state = c.req.query('state') ?? '';
  const code = c.req.query('code');
  if (!verifyState(deps.config.jwtSecret, state, deps.now().getTime())) return back('google=error&reason=invalid_state');
  if (!code) return back('google=error&reason=denied');
  try {
    const { refreshToken, email, scopes } = await exchangeCode(g.oauth, code, g.fetchFn);
    if (email.toLowerCase() !== deps.config.allowedEmail.toLowerCase()) return back('google=error&reason=wrong_account');
    const values = { id: 1, email, scopes, refreshTokenEnc: encrypt(refreshToken, g.encKey), connectedAt: deps.now() };
    await deps.db.insert(googleConnection).values(values).onConflictDoUpdate({ target: googleConnection.id, set: values });
    return back('google=connected');
  } catch (e) {
    console.error('google callback failed', e);
    return back('google=error&reason=exchange_failed');
  }
}
