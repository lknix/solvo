import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, PageTitle, Select, Spinner, useToast } from '../components/ui.tsx';
import { api, type Settings, unwrap } from '../lib/api.ts';
import { pickDriveFolder } from '../lib/google-picker.ts';
import { describeDetails } from '../lib/setup.ts';

export function SettingsPage() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => unwrap(api.GET('/api/settings')) });
  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <ErrorNote error={settings.error} />;
  return (
    <>
      <PageTitle title="Settings" />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Delivery settings={settings.data!} />
          <Google />
          <DriveFolder />
          <Tokens />
        </div>
        <div className="space-y-5">
          <Business settings={settings.data!} />
          <PaymentAccounts />
        </div>
      </div>
    </>
  );
}

function Section({ title, sub, children, testId }: { title: string; sub?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <Card className="p-5">
      <div data-testid={testId}>
        <h2 className="font-semibold">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
        <div className="mt-4">{children}</div>
      </div>
    </Card>
  );
}

function useSaveSettings(message: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => unwrap(api.PATCH('/api/settings', { body })),
    onSuccess: (data) => {
      qc.setQueryData(['settings'], data);
      toast(message);
    },
  });
}

function Delivery({ settings }: { settings: Settings }) {
  const [email, setEmail] = useState(settings.accountantEmail ?? '');
  const [cc, setCc] = useState(settings.ccSelf);
  const [subject, setSubject] = useState(settings.accountantMailSubject);
  const [body, setBody] = useState(settings.accountantMailBody);
  const save = useSaveSettings('Delivery settings saved');
  return (
    <Section title="Delivery" sub="Where approved invoices go, and the email that carries them.">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ accountantEmail: email || null, ccSelf: cc, accountantMailSubject: subject, accountantMailBody: body });
        }}
      >
        <Field label="Accountant's email (separate several with commas)">
          <Input
            type="email"
            multiple
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="info@accounting.si, accountant@example.si"
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cc} onChange={(e) => setCc(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
          Send me a copy (cc {settings.email})
        </label>
        <Field label="Email subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} required />
        </Field>
        <Field
          label="Email message"
          hint={
            <>
              Filled in per invoice: {'{številka}'}, {'{stranka}'}, {'{datum}'}, {'{znesek}'}, {'{znesek EUR}'}, {'{tečaj}'}, {'{podjetje}'}
              , {'{podpisnik}'}, {'{datum tečaja}'}. On EUR invoices the part from "= {'{znesek EUR}'}" to its closing bracket is left out.
            </>
          }
        >
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            required
            rows={9}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 font-mono text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" busy={save.isPending}>
            Save delivery settings
          </Button>
        </div>
      </form>
    </Section>
  );
}

function Business({ settings: s }: { settings: Settings }) {
  const [f, setF] = useState({
    legalName: s.legalName,
    shortName: s.shortName,
    address: s.addressLines.join('\n'),
    footerAddress: s.footerAddress,
    vatId: s.vatId,
    registrationNo: s.registrationNo,
    email: s.email,
    signatoryName: s.signatoryName,
    signatoryTitle: s.signatoryTitle,
    dueDays: String(s.dueDays),
  });
  const save = useSaveSettings('Business profile saved');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const uploadSignature = async (file: File | undefined) => {
    if (!file) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
    save.mutate({ signaturePng: dataUrl });
  };
  return (
    <Section
      testId="business"
      title="Business profile"
      sub={
        s.missingBusinessDetails.length > 0 ? (
          <>
            Printed on every invoice.{' '}
            <strong className="text-draft-fg">Needed before approving: {describeDetails(s.missingBusinessDetails)}.</strong>
          </>
        ) : (
          'Printed on every invoice.'
        )
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const { address, dueDays, ...rest } = f;
          save.mutate({
            ...rest,
            addressLines: address
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean),
            dueDays: Number(dueDays),
          });
        }}
      >
        <Field label="Legal name">
          <Input value={f.legalName} onChange={set('legalName')} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Short name">
            <Input value={f.shortName} onChange={set('shortName')} />
          </Field>
          <Field label="Email">
            <Input value={f.email} onChange={set('email')} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Address" hint="One line per row">
            <textarea
              value={f.address}
              onChange={set('address')}
              rows={2}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none"
            />
          </Field>
          <Field label="Footer address">
            <Input value={f.footerAddress} onChange={set('footerAddress')} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="VAT ID">
            <Input value={f.vatId} onChange={set('vatId')} />
          </Field>
          <Field label="Registration no.">
            <Input value={f.registrationNo} onChange={set('registrationNo')} />
          </Field>
          <Field label="Payment terms (days)">
            <Input type="number" min={0} value={f.dueDays} onChange={set('dueDays')} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Signatory">
            <Input value={f.signatoryName} onChange={set('signatoryName')} />
          </Field>
          <Field label="Title">
            <Input value={f.signatoryTitle} onChange={set('signatoryTitle')} />
          </Field>
        </div>
        <Field
          label="Signature"
          hint={
            s.hasSignature
              ? 'A signature image is set. Upload a PNG to replace it.'
              : 'No signature yet. Upload a PNG (transparent or white background).'
          }
        >
          <input
            type="file"
            accept="image/png"
            onChange={(e) => uploadSignature(e.target.files?.[0])}
            className="text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-sm file:text-ink"
          />
        </Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" busy={save.isPending}>
            Save business profile
          </Button>
        </div>
      </form>
    </Section>
  );
}

type Account = NonNullable<Awaited<ReturnType<typeof listAccounts>>>['paymentAccounts'][number];
const listAccounts = () => unwrap(api.GET('/api/payment-accounts'));

function PaymentAccounts() {
  const accounts = useQuery({ queryKey: ['payment-accounts'], queryFn: listAccounts });
  // the account being edited, 'new' while adding one, or null
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Section
      title="Payment accounts"
      sub="An invoice uses the client's account if set, otherwise the one matching its currency."
      testId="payment-accounts"
    >
      <ErrorNote error={accounts.error} />
      <ul className="divide-y divide-line">
        {accounts.data?.paymentAccounts.map((a) =>
          editing === a.id ? (
            <li key={a.id} className="py-2.5 first:pt-0">
              <AccountForm account={a} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={a.id} className="py-2.5 text-sm first:pt-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <strong>{a.label}</strong> <span className="text-muted">· {a.currency}</span>
                  <div className="num mt-0.5 text-xs text-muted">
                    {a.accountHolder} · {a.accountNumber}
                    {a.routingNumber ? ` · routing ${a.routingNumber}` : ''}
                    {a.bic ? ` · BIC ${a.bic}` : ''}
                  </div>
                </div>
                {editing === null && (
                  <Button aria-label={`Edit ${a.label}`} onClick={() => setEditing(a.id)}>
                    Edit
                  </Button>
                )}
              </div>
            </li>
          ),
        )}
      </ul>
      {editing === 'new' ? (
        <div className="mt-3 border-t border-line pt-3">
          <AccountForm onDone={() => setEditing(null)} />
        </div>
      ) : (
        editing === null && (
          <Button className="mt-3" onClick={() => setEditing('new')}>
            + Add payment account
          </Button>
        )
      )}
    </Section>
  );
}

/** Adds a payment account, or edits one (invoices already sent keep the details they were sent with). */
function AccountForm({ account, onDone }: { account?: Account; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    label: account?.label ?? '',
    currency: account?.currency ?? ('EUR' as Account['currency']),
    intro: account?.intro ?? 'Send the above amount to the following account:',
    accountHolder: account?.accountHolder ?? '',
    accountNumber: account?.accountNumber ?? '',
    routingNumber: account?.routingNumber ?? '',
    bic: account?.bic ?? '',
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, routingNumber: f.routingNumber || null, bic: f.bic || null };
      return account
        ? unwrap(api.PATCH('/api/payment-accounts/{id}', { params: { path: { id: account.id } }, body }))
        : unwrap(api.POST('/api/payment-accounts', { body }));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payment-accounts'] });
      toast(account ? 'Payment account saved' : 'Payment account added');
      onDone();
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form
      className="space-y-3"
      data-testid="payment-account-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <Field label="Label">
          <Input value={f.label} onChange={set('label')} required placeholder="Wise EUR" />
        </Field>
        <Field label="Currency">
          <Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as Account['currency'] })}>
            {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Intro text">
        <Input value={f.intro} onChange={set('intro')} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Account holder">
          <Input value={f.accountHolder} onChange={set('accountHolder')} required />
        </Field>
        <Field label="Account number / IBAN">
          <Input value={f.accountNumber} onChange={set('accountNumber')} required />
        </Field>
        <Field label="Routing number (optional)">
          <Input value={f.routingNumber} onChange={set('routingNumber')} />
        </Field>
        <Field label="BIC (optional)">
          <Input value={f.bic} onChange={set('bic')} />
        </Field>
      </div>
      <ErrorNote error={save.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {account ? 'Save account' : 'Add account'}
        </Button>
      </div>
    </form>
  );
}

function Google() {
  const status = useQuery({ queryKey: ['google'], queryFn: () => unwrap(api.GET('/api/google/status')) });
  const [error, setError] = useState<unknown>(null);
  const result = new URLSearchParams(window.location.search).get('google');
  const connect = async () => {
    try {
      const { url } = await unwrap(api.GET('/api/google/connect'));
      window.location.href = url;
    } catch (e) {
      setError(e);
    }
  };
  const s = status.data;
  const dev = s?.mode === 'dev';
  return (
    <Section title="Google" sub="Gmail sends approved invoices from your address; Drive keeps the PDFs (see Drive folder)." testId="google">
      {s && (
        <div className="space-y-3 text-sm">
          {dev ? (
            <p className="rounded-lg bg-canvas px-3 py-2 text-muted">
              <strong className="text-ink">Development mode</strong>: mail goes to Mailpit (127.0.0.1:54324) and PDFs to{' '}
              <code>.dev-storage/</code>. Nothing leaves this laptop.
            </p>
          ) : s.connected ? (
            <p className="rounded-lg bg-sent-bg px-3 py-2 text-sent-fg">
              Connected as <strong>{s.email}</strong>.
            </p>
          ) : (
            <p className="rounded-lg bg-draft-bg px-3 py-2 text-draft-fg">Not connected. Approving will fail until you connect.</p>
          )}
          {result === 'connected' && <p className="text-sent-fg">Google connected.</p>}
          {result === 'error' && (
            <ErrorNote error={new Error(`Connecting failed (${new URLSearchParams(window.location.search).get('reason')}).`)} />
          )}
          <ErrorNote error={error} />
          <Button onClick={connect} disabled={dev || !s.configured} title={dev ? 'Set GOOGLE_MODE=real (see README)' : undefined}>
            {s.connected ? 'Reconnect Google' : 'Connect Google'}
          </Button>
        </div>
      )}
    </Section>
  );
}

function DriveFolder() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['drive'], queryFn: () => unwrap(api.GET('/api/drive/folder')) });
  const [devFolders, setDevFolders] = useState<{ id: string; name: string }[] | null>(null);
  const devPick = useRef<(id: string | null) => void>(() => {});
  const saved = (s: NonNullable<typeof status.data>) => qc.setQueryData(['drive'], s);

  /** Lets the owner pick a folder: Google's Picker when deployed, a list of local folders in development. */
  const pick = async (title: string, parentId?: string): Promise<string | null> => {
    const cfg = await unwrap(api.GET('/api/drive/picker'));
    if (cfg.kind === 'google') return pickDriveFolder(cfg, { title, parentId });
    setDevFolders(cfg.folders);
    return new Promise((resolve) => {
      devPick.current = (id) => {
        setDevFolders(null);
        resolve(id);
      };
    });
  };
  const choose = useMutation({
    mutationFn: async (which: 'folder' | 'year-folder') => {
      const s = status.data!;
      const id = await pick(
        which === 'folder' ? 'Choose the folder that holds your year folders' : `Choose the ${s.year} folder inside ${s.folder?.name}`,
        which === 'year-folder' ? s.folder?.id : undefined,
      );
      if (!id) return null;
      const path = which === 'folder' ? '/api/drive/folder' : '/api/drive/year-folder';
      return unwrap(api.PUT(path, { body: { id } }));
    },
    onSuccess: (s) => s && saved(s),
  });
  const reset = useMutation({ mutationFn: () => unwrap(api.DELETE('/api/drive/folder')), onSuccess: saved });

  const s = status.data;
  return (
    <Section title="Drive folder" sub="Where approved invoice PDFs are kept, one folder per year." testId="drive-folder">
      {status.error && <ErrorNote error={status.error} />}
      {s && (
        <div className="space-y-3 text-sm">
          <p>
            PDFs are saved to <strong className="font-mono text-ink">{s.location}</strong>
            {s.folder ? null : <span className="text-muted"> (the app's own folder)</span>}.
          </p>
          {s.folder && !s.yearFolder && (
            <div className="rounded-lg bg-draft-bg px-3 py-2 text-draft-fg">
              <p>
                The app can't see a {s.year} folder in {s.folder.name}. If one exists, choose it so the app doesn't create a second;
                otherwise the app creates it with the next invoice.
              </p>
              <Button className="mt-2" onClick={() => choose.mutate('year-folder')} busy={choose.isPending}>
                Choose {s.year} folder
              </Button>
            </div>
          )}
          <ErrorNote error={choose.error ?? reset.error} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => choose.mutate('folder')} busy={choose.isPending}>
              Choose folder
            </Button>
            {s.folder && (
              <Button onClick={() => reset.mutate()} busy={reset.isPending}>
                Use the app's own folder
              </Button>
            )}
          </div>
        </div>
      )}
      <ChoiceDialog open={devFolders !== null} title="Choose a folder (development)" onClose={() => devPick.current(null)}>
        <ul className="max-h-80 space-y-1 overflow-auto">
          {devFolders?.map((f) => (
            <li key={f.id}>
              <Button className="w-full justify-start font-mono" onClick={() => devPick.current(f.id)}>
                {f.name}
              </Button>
            </li>
          ))}
          {devFolders?.length === 0 && <li className="text-muted">No folders in .dev-storage/ yet.</li>}
        </ul>
      </ChoiceDialog>
    </Section>
  );
}

/** A modal with a list to choose from and a Cancel button. */
function ChoiceDialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <div className="p-5">
        <h2 className="mb-3 text-base font-semibold">{title}</h2>
        {children}
      </div>
      <div className="flex justify-end border-t border-line px-5 py-3">
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </dialog>
  );
}

function Tokens() {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => unwrap(api.GET('/api/tokens')) });
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // A new token resets the "Copied" label, so it never vouches for an older token.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `created` is the trigger, not a value read.
  useEffect(() => setCopied(false), [created]);
  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/api/tokens', { body: { name } })),
    onSuccess: (r) => {
      setCreated({ name, token: r.token });
      setName('');
      qc.invalidateQueries({ queryKey: ['tokens'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/tokens/{id}', { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
  });
  return (
    <Section
      title="API tokens"
      sub={
        <>
          For agents such as Claude Code. Tokens can create and edit drafts, but{' '}
          <strong className="text-ink">can never approve or send</strong>.
        </>
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <div className="flex-1">
          <Input aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} placeholder="claude-code" required />
        </div>
        <Button type="submit" variant="primary" busy={create.isPending}>
          Create token
        </Button>
      </form>
      {created && (
        <div data-testid="new-token" className="mt-3 rounded-lg border border-draft-line bg-draft-bg p-3 text-sm">
          <p className="mb-2 text-draft-fg">Copy this token now. It won't be shown again.</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-1 font-mono text-xs">{created.token}</code>
            <Button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(created.token);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
      )}
      <ul className="mt-3 divide-y divide-line">
        {tokens.data?.tokens.map((t) => (
          <li key={t.id} data-testid={`token-${t.name}`} className="flex items-center justify-between py-2 text-sm">
            <div>
              <span className="font-medium">{t.name}</span>
              <span className="ml-2 text-xs text-muted">
                {t.revokedAt ? 'Revoked' : t.lastUsedAt ? `used ${new Date(t.lastUsedAt).toLocaleDateString('en-GB')}` : 'never used'}
              </span>
            </div>
            {!t.revokedAt && (
              <Button onClick={() => revoke.mutate(t.id)} busy={revoke.isPending && revoke.variables === t.id}>
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
