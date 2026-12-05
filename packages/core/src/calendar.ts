// Dates are ISO strings ("YYYY-MM-DD") throughout; arithmetic is done in UTC to avoid DST drift.

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

/** Easter Sunday (anonymous Gregorian algorithm). */
function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** TARGET2 closing days: the ECB publishes no reference rates on these. */
function targetHolidays(year: number): Set<string> {
  const easter = easterSunday(year);
  return new Set([
    `${year}-01-01`,
    addDays(easter, -2), // Good Friday
    addDays(easter, 1), // Easter Monday
    `${year}-05-01`,
    `${year}-12-25`,
    `${year}-12-26`,
  ]);
}

export function isEcbBusinessDay(iso: string): boolean {
  const weekday = toDate(iso).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !targetHolidays(Number(iso.slice(0, 4))).has(iso);
}

/** Day `day` of the month (capped at its last day), rolled back to the previous ECB business day. */
export function scheduledIssueDate(year: number, month: number, day = 30): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let iso = toIso(new Date(Date.UTC(year, month - 1, Math.min(day, lastDay))));
  while (!isEcbBusinessDay(iso)) iso = addDays(iso, -1);
  return iso;
}

const ljubljanaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Ljubljana',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayInLjubljana(now: Date): string {
  return ljubljanaDate.format(now); // en-CA formats as YYYY-MM-DD
}

const ljubljanaTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Ljubljana',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "HH:MM" wall-clock time in Ljubljana. */
export function timeInLjubljana(now: Date): string {
  return ljubljanaTime.format(now);
}

/** Slovenian public holidays that are work-free days (Zakon o praznikih in dela prostih dnevih). */
function slovenianHolidays(year: number): Set<string> {
  return new Set([
    ...['01-01', '01-02', '02-08', '04-27', '05-01', '05-02', '06-25', '08-15', '10-31', '11-01', '12-25', '12-26'].map(
      (md) => `${year}-${md}`,
    ),
    addDays(easterSunday(year), 1), // Easter Monday
  ]);
}

/** Monday–Friday and not a Slovenian work-free holiday. */
export function isSlovenianWorkingDay(iso: string): boolean {
  const weekday = toDate(iso).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !slovenianHolidays(Number(iso.slice(0, 4))).has(iso);
}

/** Working days strictly after `from` up to and including `to`. */
export function workingDaysBetween(from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isSlovenianWorkingDay(d)) n++;
  return n;
}

/**
 * An approval reminder is due once `afterWorkingDays` working days have passed since the draft was
 * created, and only on a working day during working hours (08:00–18:00 Ljubljana).
 */
export function reminderDue(createdAt: Date, now: Date, afterWorkingDays = 3): boolean {
  const today = todayInLjubljana(now);
  const time = timeInLjubljana(now);
  if (!isSlovenianWorkingDay(today) || time < '08:00' || time >= '18:00') return false;
  return workingDaysBetween(todayInLjubljana(createdAt), today) >= afterWorkingDays;
}
