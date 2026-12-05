import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, PageTitle, Select, Spinner, useToast } from '../components/ui.tsx';
import { api, type Schedule, unwrap } from '../lib/api.ts';
import { amount, docDate, money, sumAmounts } from '../lib/format.ts';
import { describeDetails } from '../lib/setup.ts';

export function SchedulesPage() {
  const schedules = useQuery({ queryKey: ['schedules'], queryFn: () => unwrap(api.GET('/api/schedules')) });
  const [adding, setAdding] = useState(false);
  if (schedules.isLoading) return <Spinner />;
  if (schedules.error) return <ErrorNote error={schedules.error} />;
  return (
    <>
      <PageTitle
        title="Schedules"
        sub="Recurring invoices. A draft is created on the issue date once the ECB rate is published (after 16:30), and you get an email to approve it."
        actions={
          !adding && (
            <Button variant="primary" onClick={() => setAdding(true)}>
              + New schedule
            </Button>
          )
        }
      />
      {adding && <NewSchedule onDone={() => setAdding(false)} />}
      <div className="grid gap-4 md:grid-cols-2">
        {schedules.data!.schedules.map((s) => (
          <ScheduleCard key={s.id} schedule={s} />
        ))}
      </div>
      {schedules.data!.schedules.length === 0 && <p className="text-sm text-muted">No schedules yet.</p>}
    </>
  );
}

function ScheduleCard({ schedule: s }: { schedule: Schedule }) {
  const [editing, setEditing] = useState(false);
  return (
    <Card className="p-5">
      <div data-testid={`schedule-${s.name}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{s.name}</h2>
            <p className="text-sm text-muted">{s.clientName}</p>
          </div>
          <span
            className={
              s.active
                ? 'rounded-full bg-sent-bg px-2 py-0.5 text-xs font-medium text-sent-fg'
                : 'rounded-full bg-canvas px-2 py-0.5 text-xs font-medium text-muted'
            }
          >
            {s.active ? 'Active' : 'Paused'}
          </span>
        </div>
        {editing ? (
          <ScheduleForm schedule={s} onDone={() => setEditing(false)} />
        ) : (
          <>
            <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-muted">Amount</dt>
              <dd className="num font-medium">{money(sumAmounts(s.lines.map((l) => l.amount)), s.currency)}</dd>
              <dt className="text-muted">When</dt>
              <dd>
                Day {s.dayOfMonth} of each month<span className="block text-xs text-muted">or the previous ECB business day</span>
              </dd>
              <dt className="text-muted">Lines</dt>
              <dd className="space-y-0.5">
                {s.lines.map((l, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: read-only list, lines are positional
                  <div key={i} className="truncate">
                    {l.description}
                  </div>
                ))}
              </dd>
            </dl>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
              <span className="text-sm">
                {s.nextIssueDate ? (
                  <>
                    Next: <strong className="num">{docDate(s.nextIssueDate)}</strong>
                  </>
                ) : (
                  <span className="text-muted">Paused</span>
                )}
              </span>
              <Button onClick={() => setEditing(true)}>Edit</Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function ScheduleForm({ schedule: s, onDone }: { schedule: Schedule; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [lines, setLines] = useState(() => s.lines.map((l) => draftLine(l.description, amount(l.amount))));
  const [currency, setCurrency] = useState(s.currency);
  const [day, setDay] = useState(String(s.dayOfMonth));
  const [active, setActive] = useState(s.active);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/api/schedules/{id}', {
          params: { path: { id: s.id } },
          body: { lines: lines.map(plain), currency, dayOfMonth: Number(day), active },
        }),
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['schedules'] });
      toast('Schedule saved; applies from the next draft');
      onDone();
    },
  });
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <ScheduleLines lines={lines} onChange={setLines} />
      <div className="grid grid-cols-3 gap-3">
        <Field label="Currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value as Schedule['currency'])}>
            {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Day of month">
          <Input type="number" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="size-4 accent-[var(--color-accent)]"
          />
          Active
        </label>
      </div>
      <ErrorNote error={save.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** A new monthly schedule. */
function NewSchedule({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => unwrap(api.GET('/api/clients')) });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => unwrap(api.GET('/api/settings')) });
  const active = clients.data?.clients.filter((c) => c.active) ?? [];
  const [f, setF] = useState({ name: '', clientId: '', currency: 'USD' as Schedule['currency'], day: '30' });
  const [lines, setLines] = useState(() => [draftLine('', '')]);
  // Fields the owner has typed or picked themselves; choosing a client fills in only the others.
  const [touched, setTouched] = useState({ currency: false, description: false });
  const pickClient = (id: string) => {
    const c = active.find((x) => x.id === id);
    setF({ ...f, clientId: id, currency: touched.currency || !c ? f.currency : c.defaultCurrency });
    if (c && !touched.description) setLines(lines.map((l, i) => (i === 0 ? { ...l, description: c.defaultLineDescription } : l)));
  };
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/schedules', {
          body: {
            name: f.name,
            clientId: f.clientId,
            currency: f.currency,
            dayOfMonth: Number(f.day),
            lines: lines.map(plain),
            active: true,
          },
        }),
      ),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['schedules'] });
      toast(s.nextIssueDate ? `Schedule created; first draft on ${docDate(s.nextIssueDate)}` : 'Schedule created');
      onDone();
    },
  });
  if (clients.isLoading || settings.isLoading) return <Spinner />;
  const missing = settings.data?.missingBusinessDetails ?? [];
  const blocker =
    missing.length > 0 ? (
      <>
        Fill in your business details in{' '}
        <Link to="/settings" className="font-medium underline">
          Settings
        </Link>{' '}
        first (missing: {describeDetails(missing)}).
      </>
    ) : active.length === 0 ? (
      <>
        Add a client first in{' '}
        <Link to="/clients" className="font-medium underline">
          Clients
        </Link>
        .
      </>
    ) : null;
  return (
    <Card className="mb-5 p-5">
      <form
        data-testid="schedule-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <h2 className="font-semibold">New schedule</h2>
        <ErrorNote error={clients.error ?? settings.error} />
        {blocker ? (
          <p className="text-sm text-muted">{blocker}</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Acme monthly" required />
              </Field>
              <Field label="Client">
                <Select value={f.clientId} onChange={(e) => pickClient(e.target.value)} required>
                  <option value="" disabled>
                    Choose a client
                  </option>
                  {active.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <ScheduleLines
              lines={lines}
              onChange={(next) => {
                if (next[0]?.description !== lines[0]?.description) setTouched({ ...touched, description: true });
                setLines(next);
              }}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Currency">
                <Select
                  value={f.currency}
                  onChange={(e) => {
                    setTouched({ ...touched, currency: true });
                    setF({ ...f, currency: e.target.value as Schedule['currency'] });
                  }}
                >
                  {['USD', 'GBP', 'CHF', 'EUR'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Day of month" hint="or the previous ECB business day">
                <Input type="number" min={1} max={31} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} required />
              </Field>
            </div>
          </>
        )}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onDone}>
            Cancel
          </Button>
          {!blocker && (
            <Button type="submit" variant="primary" busy={save.isPending}>
              Create schedule
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

type DraftLine = { key: number; description: string; amount: string };
let nextLineKey = 0;
const draftLine = (description: string, amount: string): DraftLine => ({ key: nextLineKey++, description, amount });
const plain = ({ description, amount }: DraftLine) => ({ description, amount });

/** A schedule's lines, edited locally until the form is saved: change, add and remove (at least one stays). */
function ScheduleLines({ lines, onChange }: { lines: DraftLine[]; onChange: (lines: DraftLine[]) => void }) {
  const set = (key: number, patch: Partial<DraftLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-1.5">
      {lines.map((l, i) => (
        <div key={l.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <div className="min-w-0 flex-1 basis-full sm:basis-0">
            <Input
              aria-label={`Description for line ${i + 1}`}
              placeholder={i === 0 ? 'Description' : undefined}
              value={l.description}
              onChange={(e) => set(l.key, { description: e.target.value })}
              required
            />
          </div>
          <div className="min-w-0 flex-1 sm:w-32 sm:flex-none">
            <Input
              aria-label={`Amount for line ${i + 1}`}
              placeholder="1,000.00"
              value={l.amount}
              onChange={(e) => set(l.key, { amount: e.target.value })}
              className="num text-right"
              inputMode="decimal"
              required
            />
          </div>
          <button
            type="button"
            onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
            disabled={lines.length === 1}
            title={lines.length === 1 ? 'A schedule needs at least one line' : 'Remove line'}
            aria-label={`Remove line ${i + 1}`}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-fail-fg disabled:opacity-30"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...lines, draftLine('', '')])}
        className="w-full rounded-lg border border-dashed border-line px-3 py-2 text-left text-sm text-muted hover:border-muted hover:text-ink"
      >
        + Add line
      </button>
    </div>
  );
}
