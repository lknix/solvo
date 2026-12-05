// What the stand-in ECB publishes (same formula as blackbox/env/fake-ecb.mjs), and the contract's
// conversion rule (EUR = amount ÷ rate, rounded half-up to the cent), computed with integers only.

const BASE = { USD: 11000, GBP: 8500, CHF: 9300 } as const;

/** ECB working day: not a weekend or TARGET holiday. */
export function isEcbWorkingDay(iso: string): boolean {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const wd = new Date(t).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  if (['01-01', '05-01', '12-25', '12-26'].includes(iso.slice(5))) return false;
  const easter = easterSunday(Number(iso.slice(0, 4)));
  return t !== easter - 2 * 86400000 && t !== easter + 86400000;
}

function easterSunday(y: number): number {
  const a = y % 19,
    b = Math.floor(y / 100),
    c = y % 100,
    d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  return Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}

/** The rate the stand-in ECB publishes: USD on the 30th → "1.1307". */
export const rateFor = (ccy: keyof typeof BASE, iso: string) => ((BASE[ccy] + Number(iso.slice(8, 10)) * 10 + 7) / 10000).toFixed(4);

/** EUR for an amount like "10,000.00" at a rate like "1.1300": "8,849.56". */
export function eur(amount: string, rate: string): string {
  const cents = fixed(amount, 2);
  const r = fixed(rate, 4); // ten-thousandths
  const eurCents = (2n * cents * 10000n + r) / (2n * r); // half-up
  return money(eurCents);
}

/** "10,000.5" with 2 places → 1000050n */
function fixed(decimal: string, places: number): bigint {
  const [int, frac = ''] = decimal.replace(/,/g, '').split('.');
  return BigInt(int! + frac.padEnd(places, '0').slice(0, places));
}

/** 885 956n → "8,859.56" */
export function money(cents: bigint): string {
  const s = cents.toString().padStart(3, '0');
  return `${s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${s.slice(-2)}`;
}

/** Most recent ECB working day on or before `iso`. */
export function workingDayOnOrBefore(iso: string): string {
  let t = Date.parse(`${iso}T00:00:00Z`);
  while (!isEcbWorkingDay(new Date(t).toISOString().slice(0, 10))) t -= 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------- The schedule contract's calendar, so scheduler scenarios never depend on today's date ----------

const pad = (n: number) => String(n).padStart(2, '0');
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** SCHED-1: a schedule for day `day` issues on that day (capped at month end), or the ECB working day before. */
export const issueDateFor = (y: number, m: number, day = 30) =>
  workingDayOnOrBefore(`${y}-${pad(m)}-${pad(Math.min(day, lastDayOf(y, m)))}`);

const todayInLjubljana = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana' }).format(new Date());

/** Calendar months from this one on: [year, month]. */
export function* monthsFrom(today = todayInLjubljana()): Generator<[number, number]> {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (;;) {
    yield [y, m];
    m = m === 12 ? 1 : m + 1;
    if (m === 1) y++;
  }
}

/**
 * The first issue date (for day 30) on or after today that satisfies `ok`. A schedule made today never
 * back-fills, and every earlier issue date is already past, so scenarios built on it can't be disturbed.
 */
export function nextIssueDate(ok: (issueDate: string, y: number, m: number) => boolean = () => true): string {
  const today = todayInLjubljana();
  for (const [y, m] of monthsFrom(today)) {
    const d = issueDateFor(y, m);
    if (d >= today && ok(d, y, m)) return d;
  }
  throw new Error('unreachable');
}

/** Slovenian working day (reminders count these): Monday–Friday and not a work-free holiday. */
export function isSlovenianWorkingDay(iso: string): boolean {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const wd = new Date(t).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const fixed = ['01-01', '01-02', '02-08', '04-27', '05-01', '05-02', '06-25', '08-15', '10-31', '11-01', '12-25', '12-26'];
  if (fixed.includes(iso.slice(5))) return false;
  return t !== easterSunday(Number(iso.slice(0, 4))) + 86400000; // Easter Monday
}

/** Ljubljana wall-clock time → UTC instant (CET or CEST, whichever applies that day). */
export function ljubljana(date: string, time: string): string {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Ljubljana',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(wall));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const shown = Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:00Z`);
  return new Date(wall - (shown - wall)).toISOString();
}
