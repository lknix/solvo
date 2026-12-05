// Display helpers. Amounts arrive from the API as decimal strings ("10000.00"); never parse to float for math.

export function amount(value: string): string {
  const [int, frac = ''] = value.split('.');
  const sign = int!.startsWith('-') ? '-' : '';
  const digits = int!.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}.${(`${frac}00`).slice(0, 2)}`;
}

export const money = (value: string, currency: string) => `${currency} ${amount(value)}`;

export const docDate = (iso: string) => iso.replaceAll('-', '/');

const DAY = 86_400_000;
export function relativeDay(iso: string, today: string): string {
  const diff = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
}

export type Status = 'draft' | 'sending' | 'sent' | 'failed';
const LABELS: Record<Status, string> = { draft: 'Draft', sending: 'Sending…', sent: 'Sent', failed: 'Send failed' };
export const statusLabel = (s: Status) => LABELS[s];

export function todayIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Exact sum of decimal-string amounts ("10000.00"), in integer cents: no floating point. */
export function sumAmounts(amounts: string[]): string {
  const cents = amounts.reduce((sum, a) => {
    const dot = a.indexOf('.');
    const int = dot < 0 ? a : a.slice(0, dot);
    const frac = dot < 0 ? '' : a.slice(dot + 1);
    const neg = int.startsWith('-');
    const c = BigInt(int.replace('-', '') || '0') * 100n + BigInt(`${frac}00`.slice(0, 2));
    return sum + (neg ? -c : c);
  }, 0n);
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}
