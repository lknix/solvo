import { describe, expect, it } from 'vitest';
import {
  addDays,
  isEcbBusinessDay,
  isSlovenianWorkingDay,
  reminderDue,
  scheduledIssueDate,
  timeInLjubljana,
  todayInLjubljana,
  workingDaysBetween,
} from '../src/calendar.ts';

describe('scheduledIssueDate (day 30, rolled back to previous ECB business day)', () => {
  it('rolls Sunday 2026-08-30 back to Friday 2026-08-28 (real invoice 008)', () => {
    expect(scheduledIssueDate(2026, 8)).toBe('2026-08-28');
  });
  it('keeps Wednesday 2026-09-30 (real invoice 009)', () => {
    expect(scheduledIssueDate(2026, 9)).toBe('2026-09-30');
  });
  it('keeps Friday 2026-10-30', () => {
    expect(scheduledIssueDate(2026, 10)).toBe('2026-10-30');
  });
  it('caps at the last day of February and rolls back from Sunday 2027-02-28', () => {
    expect(scheduledIssueDate(2027, 2)).toBe('2027-02-26');
  });
  it('keeps Wednesday 2026-12-30', () => {
    expect(scheduledIssueDate(2026, 12)).toBe('2026-12-30');
  });
  it('honours a custom day of month', () => {
    expect(scheduledIssueDate(2026, 10, 15)).toBe('2026-10-15');
  });
});

describe('isEcbBusinessDay', () => {
  it('is false on weekends', () => {
    expect(isEcbBusinessDay('2026-08-29')).toBe(false);
    expect(isEcbBusinessDay('2026-08-30')).toBe(false);
  });
  it('is false on Good Friday and Easter Monday 2026', () => {
    expect(isEcbBusinessDay('2026-04-03')).toBe(false);
    expect(isEcbBusinessDay('2026-04-06')).toBe(false);
  });
  it('is false on fixed TARGET holidays', () => {
    // all four fall on weekdays, so only the holiday rule can reject them
    for (const d of ['2026-01-01', '2026-05-01', '2026-12-25', '2025-12-26']) {
      expect(isEcbBusinessDay(d), d).toBe(false);
    }
  });
  it('is true on an ordinary weekday', () => {
    expect(isEcbBusinessDay('2026-09-30')).toBe(true);
  });
});

describe('addDays', () => {
  it('adds calendar days across a month boundary', () => {
    expect(addDays('2026-09-30', 5)).toBe('2026-10-05');
    expect(addDays('2026-12-30', 5)).toBe('2027-01-04');
  });
});

describe('todayInLjubljana', () => {
  it('uses Europe/Ljubljana, not UTC', () => {
    // 23:30 UTC on Oct 30 is already Oct 31 in Ljubljana (CET, +1)
    expect(todayInLjubljana(new Date('2026-10-30T23:30:00Z'))).toBe('2026-10-31');
    expect(todayInLjubljana(new Date('2026-10-30T10:00:00Z'))).toBe('2026-10-30');
  });
});

describe('timeInLjubljana', () => {
  it('gives HH:MM wall-clock time in CET/CEST', () => {
    expect(timeInLjubljana(new Date('2026-10-30T15:30:00Z'))).toBe('16:30'); // CET
    expect(timeInLjubljana(new Date('2026-07-01T15:30:00Z'))).toBe('17:30'); // CEST
  });
});

describe('Slovenian working days', () => {
  it('skips weekends and work-free holidays (incl. Easter Monday, Prešeren Day, Statehood Day)', () => {
    expect(isSlovenianWorkingDay('2027-05-03')).toBe(true); // Monday
    for (const d of ['2027-05-01', '2027-05-02', '2027-02-08', '2027-03-29', '2026-06-25', '2026-12-25', '2027-01-01'])
      expect(isSlovenianWorkingDay(d), d).toBe(false);
  });
  it('counts working days after a date', () => {
    expect(workingDaysBetween('2027-04-30', '2027-05-05')).toBe(3); // Fri → Wed (weekend, May 1–2)
    expect(workingDaysBetween('2026-12-24', '2026-12-29')).toBe(2); // Christmas + weekend
  });
});

describe('reminderDue (3 working days, on a working day, 08:00–18:00 Ljubljana)', () => {
  const created = new Date('2027-04-30T15:00:00Z'); // Fri 17:00 CEST
  const at = (iso: string) => new Date(iso);
  it('is not due over the weekend or on the following Monday and Tuesday', () => {
    for (const t of ['2027-05-01T10:00:00Z', '2027-05-03T15:00:00Z', '2027-05-04T15:00:00Z'])
      expect(reminderDue(created, at(t)), t).toBe(false);
  });
  it('is due on Wednesday, but only in working hours', () => {
    expect(reminderDue(created, at('2027-05-05T05:00:00Z'))).toBe(false); // 07:00
    expect(reminderDue(created, at('2027-05-05T07:00:00Z'))).toBe(true); // 09:00
    expect(reminderDue(created, at('2027-05-05T16:30:00Z'))).toBe(false); // 18:30
  });
  it('never fires on a holiday even when overdue', () => {
    expect(reminderDue(at('2026-12-18T15:00:00Z'), at('2026-12-25T09:00:00Z'))).toBe(false);
  });
});
