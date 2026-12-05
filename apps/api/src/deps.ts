import { fetchEcbRate } from '@invoices/core';
import type { Deps } from './context.ts';
import { connect, type Db } from './db/client.ts';
import { googleConnection } from './db/schema.ts';
import type { AppEnv } from './env.ts';
import { decrypt } from './google/crypto.ts';
import { DRIVE_FILE_SCOPE, tokenProvider } from './google/oauth.ts';
import { devMail } from './transports/dev-mail.ts';
import { devStorage } from './transports/dev-storage.ts';
import { driveStorage } from './transports/drive.ts';
import { gmailMail } from './transports/gmail.ts';

/** Production wiring of the app's dependencies from the environment. */
export function buildDeps(env: AppEnv, db: Db = connect(env.databaseUrl).db): Deps {
  const oauth = {
    clientId: env.googleClientId,
    clientSecret: env.googleClientSecret,
    redirectUri: `${env.apiUrl}/api/google/callback`,
  };
  const base = {
    db,
    now: () => new Date(),
    ecb: (currency: 'USD' | 'GBP' | 'CHF', date: string) => fetchEcbRate(currency, date, fetch, env.ecbApiUrl),
    config: {
      jwtSecret: env.jwtSecret,
      supabaseUrl: env.supabaseUrl,
      allowedEmail: env.allowedEmail,
      cronSecret: env.cronSecret,
      cronInvoker: env.cronInvoker,
      cronAudience: env.cronAudience,
      googleCertsUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      appUrl: env.appUrl,
      requireGoogleSignIn: env.requireGoogleSignIn,
    },
  };

  if (env.googleMode === 'real') {
    if (!env.googleClientId || !env.googleClientSecret || !env.tokenEncKey) {
      throw new Error('GOOGLE_MODE=real needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENC_KEY');
    }
    const refreshToken = async () => {
      const [row] = await db.select().from(googleConnection);
      if (!row) throw new Error('Google is not connected: connect it in Settings');
      return decrypt(row.refreshTokenEnc, env.tokenEncKey);
    };
    const getAccessToken = tokenProvider(oauth, refreshToken);
    return {
      ...base,
      mail: gmailMail({ from: env.allowedEmail, getAccessToken }),
      storage: driveStorage({ getAccessToken, root: env.driveRoot }),
      ...(env.pickerApiKey && env.googleProjectNumber
        ? {
            folderPicker: {
              kind: 'google' as const,
              apiKey: env.pickerApiKey,
              appId: env.googleProjectNumber,
              clientId: env.googleClientId,
              // Drive-only: the browser never holds a token that can send mail
              accessToken: tokenProvider(oauth, refreshToken, { scope: DRIVE_FILE_SCOPE }),
            },
          }
        : {}),
      google: { mode: 'real', oauth, encKey: env.tokenEncKey },
    };
  }

  return {
    ...base,
    mail: devMail({ host: env.devSmtpHost, port: env.devSmtpPort, from: env.allowedEmail }),
    // relative to the repo root when started via pnpm from apps/api
    ...((storage) => ({ storage, folderPicker: { kind: 'dev' as const, list: storage.listFolders } }))(
      devStorage(env.devStorageDir.startsWith('/') ? env.devStorageDir : `../../${env.devStorageDir}`, env.driveRoot),
    ),
    google: { mode: 'dev', oauth, encKey: env.tokenEncKey },
  };
}
