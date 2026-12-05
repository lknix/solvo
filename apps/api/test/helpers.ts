import type { RateSnapshot } from '@invoices/core';
import { DomainError } from '@invoices/core';
import { sql } from 'drizzle-orm';
import { SignJWT } from 'jose';
import { createApp, type Deps } from '../src/app.ts';
import { createApiToken } from '../src/auth.ts';
import { connect } from '../src/db/client.ts';
import { seed } from '../src/db/seed.ts';

export const JWT_SECRET = 'test-secret-with-at-least-32-characters-long!!';
export const ALLOWED = 'owner@example.com';

export const baseConfig: Deps['config'] = {
  jwtSecret: JWT_SECRET,
  supabaseUrl: 'http://127.0.0.1:1',
  allowedEmail: ALLOWED,
  cronSecret: 'cron-secret',
  googleCertsUrl: 'http://127.0.0.1:1/certs',
  appUrl: 'http://localhost:5173',
  requireGoogleSignIn: false,
};

const conn = connect(process.env.TEST_DATABASE_URL!);
export const db = conn.db;
export const closeDb = conn.close;

/** Wipe all data and re-seed (signature-less). */
export async function resetDb() {
  await db.execute(sql`truncate events, invoice_lines, invoices, schedules, clients, payment_accounts,
    invoice_counters, business_profile, api_tokens, google_connection restart identity cascade`);
  await seed(db, { signaturePng: null });
  // The cron skips periods before a schedule existed; pin "existed since" so tests don't depend on today.
  await db.execute(sql`update schedules set created_at = '2026-10-26T00:00:00Z'`);
}

export type SentMail = { to: string; cc?: string; subject: string; text: string; attachments: { filename: string; content: Uint8Array }[] };

/** Fake ECB: rates per "CCY date"; anything missing behaves like a weekend (no_ecb_rate). */
export function fakeEcb(
  rates: Record<string, string> = { 'USD 2026-10-30': '1.1439', 'USD 2026-09-30': '1.1355', 'USD 2026-10-29': '1.1400' },
) {
  const calls: string[] = [];
  const fn = async (ccy: 'USD' | 'GBP' | 'CHF', date: string): Promise<RateSnapshot> => {
    calls.push(`${ccy} ${date}`);
    const r = rates[`${ccy} ${date}`];
    if (!r) throw new DomainError('no_ecb_rate', `No ECB rate published for ${ccy} on ${date}`, 422);
    return { currency: ccy, date, ecbRate: r, sourceUrl: `ecb://${ccy}/${date}`, fetchedAt: '2026-10-30T16:00:00Z' };
  };
  return { fn, calls, rates };
}

export function fakeMail() {
  const sent: SentMail[] = [];
  let failNext = 0;
  return {
    sent,
    failTimes(n: number) {
      failNext = n;
    },
    transport: {
      async send(m: SentMail) {
        if (failNext > 0) {
          failNext--;
          throw new Error('SMTP down');
        }
        sent.push(m);
        return { messageId: `msg-${sent.length}` };
      },
    },
  };
}

export function fakeStorage() {
  const puts: { year: number; filename: string; bytes: Uint8Array }[] = [];
  return {
    puts,
    storage: {
      async put(year: number, filename: string, bytes: Uint8Array) {
        puts.push({ year, filename, bytes });
        return { ref: `mem://${year}/${filename}` };
      },
      folder: async () => null,
      findChild: async () => null,
    },
  };
}

export function makeApp(over: Partial<Deps> & { now?: () => Date } = {}) {
  const ecb = fakeEcb();
  const mail = fakeMail();
  const storage = fakeStorage();
  const deps: Deps = {
    db,
    now: over.now ?? (() => new Date('2026-10-30T16:00:00Z')),
    ecb: over.ecb ?? ecb.fn,
    mail: over.mail ?? mail.transport,
    storage: over.storage ?? storage.storage,
    config: baseConfig,
    ...over,
  };
  return { app: createApp(deps), ecb, mail, storage, deps };
}

export async function webJwt(email = ALLOWED) {
  return new SignJWT({ email, role: 'authenticated', aud: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(JWT_SECRET));
}

export async function webHeaders() {
  return { Authorization: `Bearer ${await webJwt()}`, 'Content-Type': 'application/json' };
}

export async function agentHeaders(name = 'claude-code') {
  const { token } = await createApiToken(db, name);
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}
