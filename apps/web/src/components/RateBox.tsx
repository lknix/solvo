import type { InvoiceDetail } from '../lib/api.ts';
import { amount, docDate, money } from '../lib/format.ts';

export function RateBox({ invoice: i }: { invoice: InvoiceDetail }) {
  if (!i.rate) {
    return (
      <div data-testid="rate-box" className="rounded-lg border border-line bg-canvas px-3.5 py-3 text-sm">
        <strong>{money(i.eurTotal, 'EUR')}</strong> <span className="text-muted">· invoiced in EUR, no conversion</span>
      </div>
    );
  }
  return (
    <div data-testid="rate-box" className="rounded-lg border border-sent-fg/15 bg-sent-bg/60 px-3.5 py-3 text-sm">
      <div className="num">
        <strong className="text-base">{money(i.eurTotal, 'EUR')}</strong>
        <span className="text-ink/80">
          {' '}
          · ECB reference rate EUR/{i.currency} <strong>{i.rate.ecbRate}</strong> on {docDate(i.rate.date)}
        </span>
      </div>
      <div className="num mt-1 text-xs text-muted">
        {amount(i.total)} ÷ {i.rate.ecbRate} = {amount(i.eurTotal)} (rounded half-up) ·{' '}
        <a href={i.rate.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-dotted hover:text-ink">
          source
        </a>
      </div>
    </div>
  );
}
