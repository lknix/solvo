// Reads process.env once; fails fast on missing required settings.
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see .env.example)`);
  return v;
}

export function loadEnv() {
  const googleMode = (process.env.GOOGLE_MODE ?? 'dev') as 'dev' | 'real';
  if (googleMode !== 'dev' && googleMode !== 'real') throw new Error('GOOGLE_MODE must be "dev" or "real"');
  if (!process.env.CRON_SECRET && !(process.env.CRON_INVOKER && process.env.CRON_AUDIENCE)) {
    throw new Error('Set CRON_SECRET, or CRON_INVOKER and CRON_AUDIENCE, so the hourly scheduler can run (see .env.example)');
  }
  return {
    databaseUrl: req('DATABASE_URL'),
    supabaseUrl: req('SUPABASE_URL'),
    jwtSecret: req('SUPABASE_JWT_SECRET'),
    allowedEmail: req('ALLOWED_EMAIL'),
    appUrl: req('APP_URL'),
    /** Public base URL of the API (OAuth redirect); same origin as the app when deployed. */
    apiUrl: process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 8787}`,
    /** Drive folder the app creates for PDFs; use e.g. "Invoices-dev" for a real-Google dry run. */
    driveRoot: process.env.DRIVE_ROOT ?? 'Invoices',
    /**
     * How the hourly scheduler proves itself. Deployed: a Google-signed token from the CRON_INVOKER service
     * account, for CRON_AUDIENCE (nothing secret to store). Locally and in tests: the shared CRON_SECRET.
     */
    cronSecret: process.env.CRON_SECRET || undefined,
    cronInvoker: process.env.CRON_INVOKER || undefined,
    cronAudience: process.env.CRON_AUDIENCE || undefined,
    /** ECB data API; only the black-box test environment points this at its stand-in ECB. */
    ecbApiUrl: process.env.ECB_API_URL || undefined,
    /** Set true when deployed: only Google sign-in sessions are accepted. */
    requireGoogleSignIn: process.env.AUTH_REQUIRE_GOOGLE === 'true',
    googleMode,
    devSmtpHost: process.env.DEV_SMTP_HOST ?? '127.0.0.1',
    devSmtpPort: Number(process.env.DEV_SMTP_PORT ?? 54325),
    devStorageDir: process.env.DEV_STORAGE_DIR ?? '.dev-storage',
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    tokenEncKey: process.env.TOKEN_ENC_KEY ?? '',
    /** Browser API key for the Google Picker (restricted to the Picker API and the app's domains; not a secret). */
    pickerApiKey: process.env.GOOGLE_PICKER_API_KEY ?? '',
    /** Google Cloud project number: the Picker grants the app (drive.file) access to what the owner picks. */
    googleProjectNumber: process.env.GOOGLE_PROJECT_NUMBER ?? '',
    port: Number(process.env.PORT ?? 8787),
  };
}

export type AppEnv = ReturnType<typeof loadEnv>;
