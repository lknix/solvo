import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { ApprovalBanner } from '../components/ApprovalBanner.tsx';
import { Button, Card, ErrorNote, PageTitle, Spinner, StatusPill } from '../components/ui.tsx';
import { api, type Invoice, unwrap } from '../lib/api.ts';
import { amount, docDate, money, sumAmounts, todayIso } from '../lib/format.ts';
import { setupSteps } from '../lib/setup.ts';

export function HomePage() {
  const year = Number(todayIso().slice(0, 4));
  const invoices = useQuery({
    queryKey: ['invoices', year],
    queryFn: () => unwrap(api.GET('/api/invoices', { params: { query: { year } } })),
  });
  const schedules = useQuery({ queryKey: ['schedules'], queryFn: () => unwrap(api.GET('/api/schedules')) });
  const navigate = useNavigate();

  if (invoices.isLoading) return <Spinner />;
  if (invoices.error) return <ErrorNote error={invoices.error} />;
  const list = invoices.data!.invoices;
  const stats = invoices.data!.stats;
  const drafts = list.filter((i) => i.status !== 'sent');
  const next = schedules.data?.schedules
    .filter((s) => s.active && s.nextIssueDate)
    .sort((a, b) => a.nextIssueDate!.localeCompare(b.nextIssueDate!))[0];

  return (
    <>
      <PageTitle
        title={`Invoices · ${year}`}
        actions={
          <>
            <Button onClick={() => navigate({ to: '/schedules' })}>Schedules</Button>
            <Button variant="primary" onClick={() => navigate({ to: '/invoices/new' })}>
              + New invoice
            </Button>
          </>
        }
      />

      <GettingStarted />

      {drafts.length > 0 && (
        <div className="mb-6 space-y-3">
          {drafts.map((d) => (
            <ApprovalBanner key={d.id} invoice={d} />
          ))}
        </div>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat testId="stat-eur" label={`Invoiced in ${year} · recorded in app`} value={money(stats.sentEurTotal, 'EUR')} />
        <Stat testId="stat-count" label="Invoices sent" value={String(stats.sentCount)} />
        <Stat
          testId="stat-next"
          label="Next scheduled"
          value={next ? docDate(next.nextIssueDate!) : '—'}
          sub={next ? `${next.clientName} · ${money(sumAmounts(next.lines.map((l) => l.amount)), next.currency)}` : 'No active schedule'}
        />
      </div>

      <Card className="overflow-x-auto">
        <InvoiceTable invoices={list} />
      </Card>
    </>
  );
}

/** Shown until a fresh install has what the first invoice needs; each step links to where it's done. */
function GettingStarted() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => unwrap(api.GET('/api/settings')) });
  const accounts = useQuery({ queryKey: ['payment-accounts'], queryFn: () => unwrap(api.GET('/api/payment-accounts')) });
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => unwrap(api.GET('/api/clients')) });
  const google = useQuery({ queryKey: ['google'], queryFn: () => unwrap(api.GET('/api/google/status')) });
  const error = settings.error ?? accounts.error ?? clients.error ?? google.error;
  if (error) return <ErrorNote error={error} />;
  if (!settings.data || !accounts.data || !clients.data || !google.data) return null;
  const steps = setupSteps({
    missingBusinessDetails: settings.data.missingBusinessDetails,
    accountantEmail: settings.data.accountantEmail,
    paymentAccounts: accounts.data.paymentAccounts,
    clients: clients.data.clients,
    google: google.data,
  });
  if (steps.every((s) => s.done)) return null;
  return (
    <Card className="mb-6 p-5">
      <section data-testid="getting-started" aria-labelledby="getting-started-title">
        <h2 id="getting-started-title" className="font-semibold">
          Getting started
        </h2>
        <p className="mt-0.5 text-sm text-muted">A few things to set up before your first invoice.</p>
        <ol className="mt-4 space-y-2.5">
          {steps.map((s) => (
            <li key={s.key} className="flex items-start gap-3 text-sm">
              <span
                aria-hidden="true"
                className={
                  s.done
                    ? 'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-sent-bg text-xs text-sent-fg'
                    : 'mt-0.5 size-5 shrink-0 rounded-full border border-line'
                }
              >
                {s.done ? '✓' : ''}
              </span>
              <div>
                {s.done ? (
                  <span className="text-muted line-through">{s.label}</span>
                ) : (
                  <Link to={s.to} className="font-medium hover:underline">
                    {s.label}
                  </Link>
                )}
                {s.done ? <span className="sr-only"> (done)</span> : <span className="block text-xs text-muted">{s.hint}</span>}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </Card>
  );
}

function Stat({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId: string }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div data-testid={testId} className="num mt-1 text-lg font-semibold tracking-tight">
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

function InvoiceTable({ invoices }: { invoices: Invoice[] }) {
  if (invoices.length === 0) {
    return <p className="px-4 py-10 text-center text-sm text-muted">No invoices this year yet.</p>;
  }
  return (
    <table className="w-full min-w-[640px] text-sm">
      <thead>
        <tr className="border-b border-line text-left text-xs text-muted">
          <th className="px-4 py-2.5 font-medium">No.</th>
          <th className="px-4 py-2.5 font-medium">Client</th>
          <th className="px-4 py-2.5 font-medium">Date</th>
          <th className="px-4 py-2.5 text-right font-medium">Amount</th>
          <th className="px-4 py-2.5 text-right font-medium">EUR</th>
          <th className="px-4 py-2.5 font-medium">Status</th>
        </tr>
      </thead>
      <tbody>
        {invoices.map((i) => (
          <tr key={i.id} className="group border-b border-line last:border-0 hover:bg-canvas/60">
            <td className="px-4 py-2.5 font-medium">
              <Link to="/invoices/$id" params={{ id: i.id }} className="hover:underline">
                {i.number ?? i.provisionalNumber}
                {!i.number && <span className="ml-1 text-xs font-normal text-muted">(provisional)</span>}
              </Link>
            </td>
            <td className="px-4 py-2.5">{i.client.name}</td>
            <td className="num px-4 py-2.5">{docDate(i.issueDate)}</td>
            <td className="num px-4 py-2.5 text-right">{money(i.total, i.currency)}</td>
            <td className="num px-4 py-2.5 text-right">{amount(i.eurTotal)}</td>
            <td className="px-4 py-2.5">
              <StatusPill status={i.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Shared approve mutation + confirm dialog state, used by the banner and the review screen. */
export function useApprove(invoice: Pick<Invoice, 'id' | 'updatedAt'>) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => unwrap(api.GET('/api/settings')) });
  const mutation = useMutation({
    // Sends the version on screen: the server refuses (409 stale) if it changed meanwhile.
    mutationFn: (opts: { confirmResend?: boolean } = {}) =>
      unwrap(
        api.POST('/api/invoices/{id}/approve', {
          params: { path: { id: invoice.id } },
          body: { expectedUpdatedAt: invoice.updatedAt, ...opts },
        }),
      ),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      qc.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
  return {
    open,
    setOpen,
    mutation,
    recipient: settings.data?.accountantEmail ?? null,
    ccSelf: settings.data?.ccSelf ?? false,
    me: settings.data?.email,
  };
}
