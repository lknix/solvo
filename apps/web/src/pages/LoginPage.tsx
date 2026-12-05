import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input } from '../components/ui.tsx';
import { supabase } from '../lib/supabase.ts';

const GOOGLE = import.meta.env.VITE_GOOGLE_ENABLED === 'true';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const google = async () => {
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) setError(error);
    setBusy(false);
  };

  const magic = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.href } });
    setBusy(false);
    if (error) setError(error);
    else setSent(true);
  };

  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-6 flex items-center gap-2 font-semibold">
          <span className="grid size-8 place-items-center rounded-md bg-ink text-surface">
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
            >
              <path d="M6 6h12M6 12h12M6 18h7" />
            </svg>
          </span>
          Invoices
        </div>
        <h1 className="text-lg font-semibold">Sign in</h1>
        <p className="mt-1 mb-5 text-sm text-muted">Private invoicing for one business.</p>
        {GOOGLE ? (
          <Button variant="primary" className="w-full" onClick={google} busy={busy}>
            Sign in with Google
          </Button>
        ) : sent ? (
          <p className="rounded-lg bg-sent-bg px-3 py-2 text-sm text-sent-fg">
            Check your inbox for the sign-in link. In local development it's in Mailpit at{' '}
            <a className="underline" href="http://127.0.0.1:54324" target="_blank" rel="noreferrer">
              127.0.0.1:54324
            </a>
            .
          </p>
        ) : (
          <form onSubmit={magic} className="space-y-3">
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
            </Field>
            <Button variant="primary" className="w-full" busy={busy} type="submit">
              Email me a sign-in link
            </Button>
            <p className="text-xs text-muted">Development sign-in. Google sign-in turns on once the OAuth client exists.</p>
          </form>
        )}
        <div className="mt-3">
          <ErrorNote error={error} />
        </div>
      </Card>
    </div>
  );
}
