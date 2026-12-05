import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ApproveDialog } from '../components/ApproveDialog.tsx';
import { EventLog } from '../components/EventLog.tsx';
import { LineItems } from '../components/LineItems.tsx';
import { PdfPreview } from '../components/PdfPreview.tsx';
import { RateBox } from '../components/RateBox.tsx';
import { Button, Card, ConfirmDialog, ErrorNote, Field, Input, Select, Spinner, StatusPill, useToast } from '../components/ui.tsx';
import { api, type InvoiceDetail, unwrap } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { useApprove } from './HomePage.tsx';

type Patch = {
  clientId?: string;
  currency?: 'USD' | 'GBP' | 'CHF' | 'EUR';
  issueDate?: string;
  completedDate?: string;
  dueDate?: string;
  exchangeDate?: string;
};

export function InvoicePage() {
  const { id } = useParams({ from: '/invoices/$id' });
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => unwrap(api.GET('/api/invoices/{id}', { params: { path: { id } } })),
  });
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => unwrap(api.GET('/api/clients')) });
  const [error, setError] = useState<unknown>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['invoice', id] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
  };
  const patch = useMutation({
    mutationFn: (body: Patch) => unwrap(api.PATCH('/api/invoices/{id}', { params: { path: { id } }, body })),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (e) => {
      setError(e);
      refresh(); // snap fields back to the server's values
    },
  });

  if (detail.isLoading) return <Spinner />;
  if (detail.error) return <ErrorNote error={detail.error} />;
  const inv = detail.data!;
  const editable = inv.status === 'draft';

  return (
    <>
      <Header inv={inv} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="space-y-5">
          <Card className="space-y-4 p-5">
            <Field label="Client">
              <Select
                value={inv.clientId}
                disabled={!editable || patch.isPending}
                onChange={(e) => patch.mutate({ clientId: e.target.value })}
              >
                {clients.data?.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <DateField label="Invoice date" value={inv.issueDate} disabled={!editable} onCommit={(v) => patch.mutate({ issueDate: v })} />
              <DateField
                label="Completed"
                value={inv.completedDate}
                disabled={!editable}
                onCommit={(v) => patch.mutate({ completedDate: v })}
              />
              <DateField label="Due date" value={inv.dueDate} disabled={!editable} onCommit={(v) => patch.mutate({ dueDate: v })} />
            </div>
            <LineItems invoice={inv} editable={editable} onChanged={refresh} onError={setError} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Currency">
                <Select
                  value={inv.currency}
                  disabled={!editable || patch.isPending}
                  onChange={(e) => patch.mutate({ currency: e.target.value as Patch['currency'] })}
                >
                  {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              {inv.currency !== 'EUR' && (
                <DateField
                  label="Exchange rate date"
                  value={inv.exchangeDate}
                  disabled={!editable}
                  onCommit={(v) => patch.mutate({ exchangeDate: v })}
                />
              )}
              <Field label="Total" className="col-span-2 sm:col-span-1">
                <div data-testid="total" className="num flex h-9 items-center text-base font-semibold">
                  {money(inv.total, inv.currency)}
                </div>
              </Field>
            </div>
            <ErrorNote error={error} />
            <RateBox invoice={inv} />
            <Delivery inv={inv} />
          </Card>
          <EventLog events={inv.events} />
        </div>
        <div className="lg:sticky lg:top-20 lg:self-start">
          <PdfPreview invoiceId={inv.id} version={inv.updatedAt} error={inv.docError} />
        </div>
      </div>
    </>
  );
}

function Header({ inv }: { inv: InvoiceDetail }) {
  const approve = useApprove(inv);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/invoices/{id}', { params: { path: { id: inv.id } } })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      toast('Draft deleted');
      navigate({ to: '/' });
    },
  });
  const origin = inv.origin.startsWith('schedule:')
    ? 'created by schedule'
    : inv.origin === 'legacy'
      ? 'imported'
      : `created by ${inv.origin.replace(/^(web|agent):/, '')}`;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <Link to="/" className="text-sm text-muted hover:text-ink">
          ← Invoices
        </Link>
        <h1 className="text-xl font-semibold tracking-tight">
          {inv.number ?? inv.provisionalNumber}
          {!inv.number && <span className="ml-1.5 text-sm font-normal text-muted">provisional</span>}
          <span className="font-normal text-muted"> · {inv.client.name}</span>
        </h1>
        <StatusPill status={inv.status} />
        <span className="text-xs text-muted">
          {origin} · {new Date(inv.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
        </span>
      </div>
      {inv.status !== 'sent' && (
        <div className="flex gap-2">
          {inv.status === 'draft' && (
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              Delete draft
            </Button>
          )}
          <Button variant="approve" onClick={() => approve.setOpen(true)} disabled={Boolean(inv.docError)}>
            {inv.status === 'failed' ? 'Retry sending' : 'Approve & send to accountant'}
          </Button>
        </div>
      )}
      <ApproveDialog invoice={inv} approve={approve} />
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this draft?"
        confirmLabel="Delete draft"
        variant="danger"
        busy={del.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => del.mutate()}
      >
        {inv.scheduleId ? 'It was created by a schedule; the schedule will not recreate it for this month.' : 'This cannot be undone.'}
      </ConfirmDialog>
    </div>
  );
}

function Delivery({ inv }: { inv: InvoiceDetail }) {
  const drive = useQuery({ queryKey: ['drive'], queryFn: () => unwrap(api.GET('/api/drive/folder')), enabled: inv.status !== 'sent' });
  const folder = `${drive.data?.folder?.name ?? 'Invoices'}/${inv.issueDate.slice(0, 4)}`;
  if (inv.status === 'sent') {
    return (
      <div data-testid="sent-note" className="rounded-lg bg-sent-bg px-3 py-2.5 text-sm text-sent-fg">
        Sent {inv.sentAt ? new Date(inv.sentAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
        {inv.recipient && inv.origin !== 'legacy' && (
          <>
            {' '}
            to <strong>{inv.recipient}</strong>
          </>
        )}
        . This invoice is final and can't be changed.
        {inv.storageRef && (
          <span className="mt-0.5 block truncate text-xs opacity-80" title={inv.storageRef}>
            Stored: {inv.storageRef}
          </span>
        )}
      </div>
    );
  }
  return (
    <p data-testid="recipient" className="text-xs text-muted">
      On approval it gets its final number, is saved to Drive as{' '}
      <span className="font-mono">
        {drive.data ? `${folder}/` : ''}invoice_{inv.client.key}-{inv.provisionalNumber ?? inv.number}.pdf
      </span>{' '}
      and emailed to{' '}
      {inv.recipient ? (
        <strong className="text-ink">{inv.recipient}</strong>
      ) : (
        <Link to="/settings" className="text-fail-fg underline">
          set the accountant's email in Settings
        </Link>
      )}
      .
    </p>
  );
}

/**
 * Date input that commits when the value actually changed: on blur/enter, or shortly after the last change
 * (phones' date pickers often never blur the field; the pause skips half-typed dates on desktop).
 */
function DateField({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onCommit: (v: string) => void;
}) {
  const [local, setLocal] = useState(value);
  const sent = useRef(value); // what was last committed, so blur + timer don't save the same date twice
  useEffect(() => {
    setLocal(value);
    sent.current = value;
  }, [value]);
  const commit = () => {
    if (local && local !== sent.current) {
      sent.current = local;
      onCommit(local);
    }
  };
  // Phones (Android's date picker) may never blur the field: commit 1.2 s after the last change.
  // The latest onCommit, without restarting the timer whenever the parent re-renders.
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  useEffect(() => {
    if (!local || local === sent.current) return;
    const t = setTimeout(() => {
      if (local === sent.current) return; // blur or Enter already saved it
      sent.current = local;
      onCommitRef.current(local);
    }, 1200);
    return () => clearTimeout(t);
  }, [local]);
  return (
    <Field label={label}>
      <Input
        type="date"
        value={local}
        disabled={disabled}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </Field>
  );
}
