import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/env.ts';

const REQUIRED = {
  DATABASE_URL: 'postgresql://x',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_JWT_SECRET: 'secret',
  ALLOWED_EMAIL: 'owner@example.com',
  APP_URL: 'http://localhost:5173',
  CRON_SECRET: 'cron',
};

function withEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v as string);
}

afterEach(() => vi.unstubAllEnvs());

describe('loadEnv', () => {
  it('reads required settings and fills sensible defaults', () => {
    withEnv({ ...REQUIRED, GOOGLE_MODE: undefined, PORT: undefined, API_URL: undefined, DRIVE_ROOT: undefined, ECB_API_URL: '' });
    const env = loadEnv();
    expect(env).toMatchObject({
      databaseUrl: 'postgresql://x',
      allowedEmail: 'owner@example.com',
      googleMode: 'dev',
      port: 8787,
      apiUrl: 'http://localhost:8787',
      driveRoot: 'Invoices',
      requireGoogleSignIn: false,
      ecbApiUrl: undefined,
    });
  });

  it.each(Object.keys(REQUIRED))('fails fast, naming the variable, when %s is missing', (name) => {
    withEnv({ ...REQUIRED, [name]: '' });
    expect(() => loadEnv()).toThrow(name);
  });

  it('accepts the scheduler identity instead of CRON_SECRET (deployed)', () => {
    withEnv({ ...REQUIRED, CRON_SECRET: '', CRON_INVOKER: 'cron@p.iam.gserviceaccount.com', CRON_AUDIENCE: 'https://app' });
    expect(loadEnv()).toMatchObject({ cronSecret: undefined, cronInvoker: 'cron@p.iam.gserviceaccount.com', cronAudience: 'https://app' });
    withEnv({ CRON_AUDIENCE: '' });
    expect(() => loadEnv(), 'an invoker needs its audience').toThrow('CRON_SECRET');
  });

  it('refuses an unknown GOOGLE_MODE', () => {
    withEnv({ ...REQUIRED, GOOGLE_MODE: 'prod' });
    expect(() => loadEnv()).toThrow(/GOOGLE_MODE/);
  });

  it('only accepts the literal "true" for AUTH_REQUIRE_GOOGLE', () => {
    withEnv({ ...REQUIRED, AUTH_REQUIRE_GOOGLE: 'true' });
    expect(loadEnv().requireGoogleSignIn).toBe(true);
    withEnv({ AUTH_REQUIRE_GOOGLE: '1' });
    expect(loadEnv().requireGoogleSignIn).toBe(false);
  });

  it('derives the API URL from PORT when API_URL is unset', () => {
    withEnv({ ...REQUIRED, PORT: '9000', API_URL: undefined });
    expect(loadEnv()).toMatchObject({ port: 9000, apiUrl: 'http://localhost:9000' });
  });
});
