import type { RateSnapshot } from '@invoices/core';
import type { Db } from './db/client.ts';
import type { OAuthConfig } from './google/oauth.ts';
import type { MailTransport, Storage } from './transports/types.ts';

export type Actor = { kind: 'web' | 'agent' | 'cron'; name: string };

type Config = {
  /** HS256 secret for Supabase-issued JWTs (local dev / legacy projects). */
  jwtSecret: string;
  /** Used to fetch the JWKS for asymmetric Supabase JWTs. */
  supabaseUrl: string;
  allowedEmail: string;
  /** Shared secret the scheduler may send as X-Cron-Secret (local and test setups). */
  cronSecret?: string;
  /** Deployed: the scheduler's service account, whose Google-signed token (for cronAudience) is accepted. */
  cronInvoker?: string;
  cronAudience?: string;
  /** Google's token-signing keys (https://www.googleapis.com/oauth2/v3/certs); tests use a local server. */
  googleCertsUrl: string;
  appUrl: string;
  /** Deployed: only sessions from Google sign-in count (blocks email sign-ups claiming the owner's address). */
  requireGoogleSignIn: boolean;
};

export type Deps = {
  db: Db;
  now: () => Date;
  ecb: (currency: 'USD' | 'GBP' | 'CHF', date: string) => Promise<RateSnapshot>;
  mail: MailTransport;
  storage: Storage;
  config: Config;
  /** How Settings lets the owner choose the Drive folder: Google's Picker, or a list of local folders in dev. */
  folderPicker?:
    | { kind: 'google'; apiKey: string; appId: string; clientId: string; accessToken: () => Promise<string> }
    | { kind: 'dev'; list: () => Promise<{ id: string; name: string }[]> };
  /** Google OAuth for real Drive/Gmail; absent in dev mode. */
  google?: { mode: 'dev' | 'real'; oauth: OAuthConfig; encKey: string; fetchFn?: typeof fetch };
};

export type Env = { Variables: { actor: Actor; deps: Deps } };

/** "web:owner@…", "agent:claude-code", "cron" — stored on events. */
export const actorLabel = (a: Actor) => (a.kind === 'cron' ? 'cron' : `${a.kind}:${a.name}`);
