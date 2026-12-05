import { describe, expect, it } from 'vitest';
import { amount, docDate, money, relativeDay, statusLabel, sumAmounts, todayIso } from '../src/lib/format.ts';

describe('money', () => {
  it('formats amounts with currency and thousands separators', () => {
    expect(money('10000.00', 'USD')).toBe('USD 10,000.00');
    expect(money('8806.69', 'EUR')).toBe('EUR 8,806.69');
    expect(money('0.5', 'EUR')).toBe('EUR 0.50');
  });
});

describe('docDate', () => {
  it('shows dates the way the invoice prints them', () => {
    expect(docDate('2026-09-30')).toBe('2026/09/30');
  });
});

describe('relativeDay', () => {
  it('says today / in N days / N days ago', () => {
    expect(relativeDay('2026-10-30', '2026-10-30')).toBe('today');
    expect(relativeDay('2026-10-31', '2026-10-30')).toBe('tomorrow');
    expect(relativeDay('2026-10-30', '2026-10-26')).toBe('in 4 days');
    expect(relativeDay('2026-10-25', '2026-10-26')).toBe('yesterday');
    expect(relativeDay('2026-10-20', '2026-10-26')).toBe('6 days ago');
  });
});

describe('statusLabel', () => {
  it('maps API statuses to human labels', () => {
    expect(statusLabel('draft')).toBe('Draft');
    expect(statusLabel('sending')).toBe('Sending…');
    expect(statusLabel('sent')).toBe('Sent');
    expect(statusLabel('failed')).toBe('Send failed');
  });
});

describe('amount', () => {
  it('keeps the sign and pads the cents', () => {
    expect(amount('-1234.5')).toBe('-1,234.50');
    expect(amount('1234567')).toBe('1,234,567.00');
  });
});

describe('sumAmounts', () => {
  it('adds decimal strings exactly, where floating point would not', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30');
    expect(sumAmounts(['10000.00', '2345.67'])).toBe('12345.67');
    expect(sumAmounts(['9007199254740993.01', '0.01'])).toBe('9007199254740993.02');
  });

  it('handles whole numbers, single-digit cents, negatives and nothing at all', () => {
    expect(sumAmounts(['5', '0.5', '.25'])).toBe('5.75');
    expect(sumAmounts(['10.00', '-12.25'])).toBe('-2.25');
    expect(sumAmounts([])).toBe('0.00');
  });
});

describe('todayIso', () => {
  it('uses the Ljubljana calendar day, not UTC', () => {
    expect(todayIso(new Date('2026-10-30T23:30:00Z'))).toBe('2026-10-31'); // 00:30 CET on the 31st
    expect(todayIso(new Date('2026-06-30T21:59:00Z'))).toBe('2026-06-30'); // 23:59 CEST
  });
});
