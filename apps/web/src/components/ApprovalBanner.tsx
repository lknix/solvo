import { Link } from '@tanstack/react-router';
import type { Invoice } from '../lib/api.ts';
import { docDate, money } from '../lib/format.ts';
import { useApprove } from '../pages/HomePage.tsx';
import { ApproveDialog } from './ApproveDialog.tsx';
import { Button } from './ui.tsx';

export function ApprovalBanner({ invoice: i }: { invoice: Invoice }) {
  const approve = useApprove(i);
  const failed = i.status === 'failed';
  return (
    <div
      data-testid={`banner-${i.id}`}
      className={
        failed
          ? 'rounded-xl border border-fail-fg/30 bg-fail-bg px-4 py-3.5'
          : 'rounded-xl border border-draft-line bg-draft-bg px-4 py-3.5'
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-ink">
            {i.number ?? i.provisionalNumber} · {i.client.name}
            <span className={failed ? 'ml-2 font-normal text-fail-fg' : 'ml-2 font-normal text-draft-fg'}>
              {failed ? '— sending failed, approve again to retry' : '— ready for approval'}
            </span>
          </div>
          <div className="num mt-0.5 text-sm text-ink/80">
            {money(i.total, i.currency)}
            {i.rate && (
              <>
                {' '}
                = <strong className="font-semibold text-ink">{money(i.eurTotal, 'EUR')}</strong>
                <span className="text-muted">
                  {' '}
                  · ECB {i.rate.ecbRate} on {docDate(i.rate.date)}
                </span>
              </>
            )}
            <span className="text-muted"> · dated {docDate(i.issueDate)}</span>
          </div>
        </div>
        <div className="flex gap-2">
          <Link
            to="/invoices/$id"
            params={{ id: i.id }}
            className="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium hover:bg-canvas"
          >
            Review
          </Link>
          <Button variant="approve" onClick={() => approve.setOpen(true)}>
            Approve &amp; send
          </Button>
        </div>
      </div>
      <ApproveDialog invoice={i} approve={approve} />
    </div>
  );
}
