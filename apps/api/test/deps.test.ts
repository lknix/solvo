import { describe, expect, it } from 'vitest';
import { buildDeps } from '../src/deps.ts';
import type { AppEnv } from '../src/env.ts';
import { db } from './helpers.ts';

const env: AppEnv = {
  databaseUrl: 'x',
  supabaseUrl: 'http://s',
  jwtSecret: 'j',
  allowedEmail: 'owner@example.com',
  appUrl: 'http://app',
  apiUrl: 'http://api',
  driveRoot: 'Invoices',
  cronSecret: 'c',
  cronInvoker: undefined,
  cronAudience: undefined,
  ecbApiUrl: undefined,
  requireGoogleSignIn: false,
  googleMode: 'dev',
  devSmtpHost: '127.0.0.1',
  devSmtpPort: 54325,
  devStorageDir: '/tmp/x',
  googleClientId: '',
  googleClientSecret: '',
  tokenEncKey: '',
  pickerApiKey: '',
  googleProjectNumber: '',
  port: 8787,
};

describe('buildDeps', () => {
  it('uses dev transports by default', () => {
    expect(buildDeps(env, db).google?.mode).toBe('dev');
  });
  it('refuses real mode without Google credentials', () => {
    expect(() => buildDeps({ ...env, googleMode: 'real' }, db)).toThrow(/GOOGLE_CLIENT_ID/);
  });
  it('wires real mode with the OAuth redirect on the API URL', () => {
    const deps = buildDeps({ ...env, googleMode: 'real', googleClientId: 'id', googleClientSecret: 's', tokenEncKey: 'k' }, db);
    expect(deps.google).toMatchObject({ mode: 'real', oauth: { redirectUri: 'http://api/api/google/callback' } });
  });
  it('offers the Google Picker only when its API key and project number are set', () => {
    const real = { ...env, googleMode: 'real' as const, googleClientId: 'id', googleClientSecret: 's', tokenEncKey: 'k' };
    expect(buildDeps(real, db).folderPicker).toBeUndefined();
    expect(buildDeps({ ...real, pickerApiKey: 'key', googleProjectNumber: '123' }, db).folderPicker).toMatchObject({
      kind: 'google',
      apiKey: 'key',
      appId: '123',
      clientId: 'id',
    });
    expect(buildDeps(env, db).folderPicker?.kind).toBe('dev');
  });
  it('fails a real-mode send clearly when Google is not connected', async () => {
    const deps = buildDeps({ ...env, googleMode: 'real', googleClientId: 'id', googleClientSecret: 's', tokenEncKey: 'k' }, db);
    await expect(deps.mail.send({ to: 'a@b.c', subject: 's', text: 't', attachments: [] })).rejects.toThrow(/connect it in Settings/);
  });
});
