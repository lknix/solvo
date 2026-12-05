import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { createRemoteJWKSet, decodeProtectedHeader, type JWTPayload, jwtVerify } from 'jose';
import type { Deps, Env } from './context.ts';
import type { Db } from './db/client.ts';
import { apiTokens } from './db/schema.ts';
import { forbidden, unauthenticated } from './errors.ts';

const TOKEN_PREFIX = 'inv_';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Creates an agent token; the plaintext is returned once and only its hash is stored. */
export async function createApiToken(db: Db, name: string) {
  const token = `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
  const [row] = await db
    .insert(apiTokens)
    .values({ name, hash: sha256(token) })
    .returning();
  return { token, id: row!.id };
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function verifySupabaseJwt(token: string, secret: string, supabaseUrl: string): Promise<JWTPayload> {
  const { alg } = decodeProtectedHeader(token);
  if (alg === 'HS256') {
    return (await jwtVerify(token, new TextEncoder().encode(secret), { audience: 'authenticated' })).payload;
  }
  let jwks = jwksCache.get(supabaseUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`));
    jwksCache.set(supabaseUrl, jwks);
  }
  return (await jwtVerify(token, jwks, { audience: 'authenticated' })).payload;
}

/**
 * Is this the deployed scheduler? Cloud Scheduler sends a Google-signed ID token for its service account
 * (Authorization: Bearer). Accepted only for that account, for this app's audience, signed by Google.
 */
export async function isSchedulerToken(header: string | undefined, config: Deps['config']): Promise<boolean> {
  const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!bearer || !config.cronInvoker || !config.cronAudience) return false;
  const url = config.googleCertsUrl;
  let jwks = jwksCache.get(url);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, jwks);
  }
  try {
    const { payload } = await jwtVerify(bearer, jwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: config.cronAudience,
      algorithms: ['RS256'],
    });
    return payload.email === config.cronInvoker && payload.email_verified === true;
  } catch {
    return false;
  }
}

/** Resolves the caller to a web (Supabase session) or agent (API token) actor. */
export const authenticate: MiddlewareHandler<Env> = async (c, next) => {
  const { db, config } = c.var.deps;
  const header = c.req.header('Authorization') ?? '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!bearer) throw unauthenticated();

  if (bearer.startsWith(TOKEN_PREFIX)) {
    const [tok] = await db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(apiTokens.hash, sha256(bearer)), isNull(apiTokens.revokedAt)))
      .returning();
    if (!tok) throw unauthenticated();
    c.set('actor', { kind: 'agent', name: tok.name });
    return next();
  }

  let payload: JWTPayload;
  try {
    payload = await verifySupabaseJwt(bearer, config.jwtSecret, config.supabaseUrl);
  } catch {
    throw unauthenticated();
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  if (email !== config.allowedEmail.toLowerCase()) throw forbidden('This account is not allowed');
  const providers = (payload.app_metadata as { providers?: string[] } | undefined)?.providers ?? [];
  if (config.requireGoogleSignIn && !providers.includes('google')) throw forbidden('Sign in with Google');
  c.set('actor', { kind: 'web', name: email });
  return next();
};

/** Approve/send, settings and token management are for the owner's signed-in session only. */
export const requireWeb: MiddlewareHandler<Env> = async (c, next) => {
  if (c.var.actor.kind !== 'web') throw forbidden('Only a signed-in user can do this; API tokens cannot');
  return next();
};
