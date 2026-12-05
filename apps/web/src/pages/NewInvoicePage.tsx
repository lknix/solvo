import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, PageTitle, Select, Spinner } from '../components/ui.tsx';
import { api, unwrap } from '../lib/api.ts';
import { todayIso } from '../lib/format.ts';

type Currency = 'USD' | 'GBP' | 'CHF' | 'EUR';

export function NewInvoicePage() {
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => unwrap(api.GET('/api/clients')) });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [clientId, setClientId] = useState('');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [currency, setCurrency] = useState<Currency>('USD');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');

  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/api/invoices', { body: { clientId, issueDate, currency, lines: [{ description, amount }] } })),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      navigate({ to: '/invoices/$id', params: { id: inv.id } });
    },
  });

  if (clients.isLoading) return <Spinner />;
  const active = clients.data?.clients.filter((c) => c.active) ?? [];

  const pick = (id: string) => {
    setClientId(id);
    const c = active.find((x) => x.id === id);
    if (c) {
      setCurrency(c.defaultCurrency);
      setDescription(c.defaultLineDescription);
    }
  };

  return (
    <>
      <PageTitle title="New invoice" sub="Creates a draft. You review it, then approve to send it to your accountant." />
      <Card className="max-w-2xl p-5">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field
            label="Client"
            hint={
              <>
                Missing one?{' '}
                <Link to="/clients" className="underline">
                  Add a client
                </Link>
                .
              </>
            }
          >
            <Select value={clientId} onChange={(e) => pick(e.target.value)} required>
              <option value="" disabled>
                Choose a client…
              </option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Invoice date" hint="The ECB rate of this date is used.">
              <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
            </Field>
            <Field label="Currency">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-[1fr_9rem] gap-3">
            <Field label="Description">
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                placeholder="Software engineering and consulting services"
              />
            </Field>
            <Field label="Amount">
              <Input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                inputMode="decimal"
                placeholder="10,000.00"
                className="num text-right"
              />
            </Field>
          </div>
          <p className="text-xs text-muted">You can add more lines (e.g. a bonus) on the next screen.</p>
          <ErrorNote error={create.error} />
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => navigate({ to: '/' })}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={create.isPending} disabled={!clientId}>
              Create draft
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
