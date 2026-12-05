import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, PageTitle, Select, Spinner, useToast } from '../components/ui.tsx';
import { api, type Client, unwrap } from '../lib/api.ts';

type Currency = Client['defaultCurrency'];

export function ClientsPage() {
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => unwrap(api.GET('/api/clients')) });
  const [editing, setEditing] = useState<Client | 'new' | null>(null);
  if (clients.isLoading) return <Spinner />;
  if (clients.error) return <ErrorNote error={clients.error} />;
  return (
    <>
      <PageTitle
        title="Clients"
        sub="Who you invoice. Issued invoices keep their own copy of these details."
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            + Add client
          </Button>
        }
      />
      {editing === 'new' && <ClientForm onDone={() => setEditing(null)} />}
      <div className="grid gap-3 md:grid-cols-2">
        {clients.data!.clients.map((c) =>
          editing !== 'new' && editing?.id === c.id ? (
            <ClientForm key={c.id} client={c} onDone={() => setEditing(null)} />
          ) : (
            <Card key={c.id} className="p-5">
              <div data-testid={`client-${c.key}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold">{c.name}</h2>
                    <p className="font-mono text-xs text-muted">
                      {c.key} · {c.defaultCurrency}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!c.active && <span className="rounded-full bg-canvas px-2 py-0.5 text-xs text-muted">Inactive</span>}
                    <Button onClick={() => setEditing(c)}>Edit</Button>
                  </div>
                </div>
                <address className="mt-3 text-sm not-italic text-ink/80">
                  {c.addressLines.length ? (
                    c.addressLines.map((l) => <div key={l}>{l}</div>)
                  ) : (
                    <span className="text-fail-fg">Address missing</span>
                  )}
                </address>
                <p className="mt-2 truncate text-xs text-muted">Line: {c.defaultLineDescription}</p>
              </div>
            </Card>
          ),
        )}
      </div>
    </>
  );
}

function ClientForm({ client, onDone }: { client?: Client; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [key, setKey] = useState(client?.key ?? '');
  const [name, setName] = useState(client?.name ?? '');
  const [address, setAddress] = useState(client?.addressLines.join('\n') ?? '');
  const [currency, setCurrency] = useState<Currency>(client?.defaultCurrency ?? 'USD');
  const [line, setLine] = useState(client?.defaultLineDescription ?? 'Software engineering and consulting services');
  const [legalNote, setLegalNote] = useState(client?.legalNote ?? '');
  const [active, setActive] = useState(client?.active ?? true);
  const [paymentAccountId, setPaymentAccountId] = useState(client?.paymentAccountId ?? '');
  const accounts = useQuery({ queryKey: ['payment-accounts'], queryFn: () => unwrap(api.GET('/api/payment-accounts')) });

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        addressLines: address
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
        defaultCurrency: currency,
        defaultLineDescription: line,
        active,
        paymentAccountId: paymentAccountId || null,
        ...(legalNote ? { legalNote } : {}),
      };
      return client
        ? unwrap(api.PATCH('/api/clients/{id}', { params: { path: { id: client.id } }, body }))
        : unwrap(api.POST('/api/clients', { body: { ...body, key } }));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      toast(client ? 'Client saved' : 'Client added');
      onDone();
    },
  });

  return (
    <Card className="mb-3 p-5 md:col-span-2">
      <form
        data-testid="client-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <h2 className="font-semibold">{client ? `Edit ${client.name}` : 'New client'}</h2>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Key" hint="Used in file names">
            <Input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              disabled={Boolean(client)}
              required
              pattern="[a-z0-9-]{2,40}"
              placeholder="acme"
            />
          </Field>
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Acme Ltd" />
          </Field>
        </div>
        <Field label="Address" hint="One line per row, as printed on the invoice">
          <textarea
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Default currency">
            <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Default line description">
            <Input value={line} onChange={(e) => setLine(e.target.value)} required />
          </Field>
        </div>
        <Field label="Payment account" hint="Where this client pays; printed on its invoices">
          <Select value={paymentAccountId} onChange={(e) => setPaymentAccountId(e.target.value)}>
            <option value="">The account for the invoice's currency</option>
            {accounts.data?.paymentAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {a.currency}
              </option>
            ))}
          </Select>
        </Field>
        {client && (
          <Field
            label="Legal note"
            hint={
              <>
                Printed under the payment details; <code>{'{eur}'}</code> becomes the EUR total.
              </>
            }
          >
            <textarea
              value={legalNote}
              onChange={(e) => setLegalNote(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="size-4 accent-[var(--color-accent)]"
            aria-label="Active"
          />
          Active
        </label>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            Save client
          </Button>
        </div>
      </form>
    </Card>
  );
}
