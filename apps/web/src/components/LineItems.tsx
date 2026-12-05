import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, type InvoiceDetail, unwrap } from '../lib/api.ts';
import { amount } from '../lib/format.ts';
import { Button, Input } from './ui.tsx';

type Line = InvoiceDetail['lines'][number];

export function LineItems({
  invoice,
  editable,
  onChanged,
  onError,
}: {
  invoice: InvoiceDetail;
  editable: boolean;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <div className="mb-1 flex text-xs font-medium text-muted">
        <span className="w-6">#</span>
        <span className="flex-1">Description</span>
        <span className="hidden w-32 shrink-0 pr-3 text-right sm:block">Amount</span>
        {editable && <span className="hidden w-8 sm:block" />}
      </div>
      <div className="space-y-1.5">
        {invoice.lines.map((l, i) => (
          <LineRow
            key={l.id}
            invoiceId={invoice.id}
            line={l}
            index={i}
            editable={editable}
            canRemove={invoice.lines.length > 1}
            onChanged={onChanged}
            onError={onError}
          />
        ))}
        {editable &&
          (adding ? (
            <NewLine
              invoiceId={invoice.id}
              index={invoice.lines.length}
              onDone={() => setAdding(false)}
              onChanged={onChanged}
              onError={onError}
            />
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="w-full rounded-lg border border-dashed border-line px-3 py-2 text-left text-sm text-muted hover:border-muted hover:text-ink"
            >
              + Add line
            </button>
          ))}
      </div>
    </div>
  );
}

function LineRow({
  invoiceId,
  line,
  index,
  editable,
  canRemove,
  onChanged,
  onError,
}: {
  invoiceId: string;
  line: Line;
  index: number;
  editable: boolean;
  canRemove: boolean;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [description, setDescription] = useState(line.description);
  const [value, setValue] = useState(amount(line.amount));
  useEffect(() => setDescription(line.description), [line.description]);
  useEffect(() => setValue(amount(line.amount)), [line.amount]);

  const save = useMutation({
    mutationFn: (body: { description?: string; amount?: string }) =>
      unwrap(api.PATCH('/api/invoices/{id}/lines/{lineId}', { params: { path: { id: invoiceId, lineId: line.id } }, body })),
    onSuccess: onChanged,
    onError: (e) => {
      onError(e);
      setDescription(line.description);
      setValue(amount(line.amount));
    },
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/invoices/{id}/lines/{lineId}', { params: { path: { id: invoiceId, lineId: line.id } } })),
    onSuccess: onChanged,
    onError,
  });

  const commitDescription = () => description.trim() && description !== line.description && save.mutate({ description });
  const commitAmount = () => value !== amount(line.amount) && save.mutate({ amount: value });

  return (
    <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
      <span className="num w-4 shrink-0 text-sm text-muted">{index + 1}.</span>
      <div className="min-w-0 flex-1 basis-[calc(100%-1.5rem)] sm:basis-0">
        <Input
          aria-label={`Description for line ${index + 1}`}
          value={description}
          disabled={!editable}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={commitDescription}
        />
      </div>
      <div className="ml-6 min-w-0 flex-1 sm:ml-0 sm:w-32 sm:flex-none">
        <Input
          aria-label={`Amount for line ${index + 1}`}
          value={value}
          disabled={!editable}
          inputMode="decimal"
          onChange={(e) => setValue(e.target.value)}
          onBlur={commitAmount}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="num text-right"
        />
      </div>
      {editable && (
        <button
          type="button"
          onClick={() => remove.mutate()}
          disabled={!canRemove || remove.isPending}
          title={canRemove ? 'Remove line' : 'An invoice needs at least one line'}
          aria-label={`Remove line ${index + 1}`}
          className="grid size-8 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-fail-fg disabled:opacity-30"
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
}

function NewLine({
  invoiceId,
  index,
  onDone,
  onChanged,
  onError,
}: {
  invoiceId: string;
  index: number;
  onDone: () => void;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [description, setDescription] = useState('');
  const [value, setValue] = useState('');
  const add = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/api/invoices/{id}/lines', { params: { path: { id: invoiceId } }, body: { description, amount: value } })),
    onSuccess: () => {
      onChanged();
      onDone();
    },
    onError,
  });
  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-lg bg-canvas p-1.5 sm:flex-nowrap"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <span className="num w-4 shrink-0 pl-0.5 text-sm text-muted">{index + 1}.</span>
      <div className="min-w-0 flex-1 basis-[calc(100%-1.5rem)] sm:basis-0">
        <Input
          aria-label="New line description"
          placeholder="e.g. Annual bonus"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          autoFocus
          required
        />
      </div>
      <div className="ml-6 min-w-0 flex-1 sm:ml-0 sm:w-28 sm:flex-none">
        <Input
          aria-label="New line amount"
          placeholder="0.00"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          inputMode="decimal"
          required
          className="num text-right"
        />
      </div>
      <Button type="submit" variant="primary" busy={add.isPending}>
        Add
      </Button>
      <Button type="button" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}
