import type { InvoiceDetail } from '../lib/api.ts';
import { Card } from './ui.tsx';

const LABELS: Record<string, string> = {
  created: 'Created',
  edited: 'Edited',
  line_added: 'Line added',
  line_edited: 'Line edited',
  line_removed: 'Line removed',
  approved: 'Approved',
  retry: 'Retried',
  stored: 'Stored',
  sent: 'Sent',
  send_failed: 'Send failed',
  reminded: 'Reminder sent',
  imported: 'Imported',
};

function describe(diff: Record<string, unknown> | null): string {
  if (!diff) return '';
  return Object.entries(diff)
    .map(([k, v]) => {
      if (v && typeof v === 'object' && 'from' in v && 'to' in v) {
        const { from, to } = v as { from: unknown; to: unknown };
        const fmt = (x: unknown) => (Array.isArray(x) ? x.join('; ') : String(x ?? '—'));
        return `${k} ${fmt(from)} → ${fmt(to)}`;
      }
      return `${k}: ${String(v)}`;
    })
    .join(' · ');
}

const actorName = (a: string) => (a === 'cron' ? 'schedule' : a.replace(/^(web|agent):/, (_m, kind) => (kind === 'agent' ? 'agent ' : '')));

export function EventLog({ events }: { events: InvoiceDetail['events'] }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 text-sm font-semibold">What changed</h2>
      <ol data-testid="event-log" className="space-y-2.5">
        {events
          .map((e, i) => ({ e, i }))
          .reverse()
          .map(({ e, i }) => (
            // The log is append-only, so an event's position never changes; time + type can repeat
            // within one transaction.
            <li key={i} className="flex gap-3 text-sm">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted/60" />
              <div className="min-w-0">
                <span className="font-medium">{LABELS[e.type] ?? e.type}</span>
                <span className="text-muted">
                  {' '}
                  · {actorName(e.actor)} · {new Date(e.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
                {describe(e.diff as Record<string, unknown> | null) && (
                  <div className="num mt-0.5 break-words text-xs text-muted">{describe(e.diff as Record<string, unknown> | null)}</div>
                )}
              </div>
            </li>
          ))}
      </ol>
    </Card>
  );
}
