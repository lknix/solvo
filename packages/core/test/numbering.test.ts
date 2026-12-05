import { describe, expect, it } from 'vitest';
import { formatDocDate, formatInvoiceNumber } from '../src/numbering.ts';

describe('formatInvoiceNumber', () => {
  it('zero-pads to three digits with the year', () => {
    expect(formatInvoiceNumber(9, 2026)).toBe('009-2026');
    expect(formatInvoiceNumber(10, 2026)).toBe('010-2026');
    expect(formatInvoiceNumber(123, 2027)).toBe('123-2027');
  });
  it('rejects sequence numbers outside 1..999', () => {
    expect(() => formatInvoiceNumber(0, 2026)).toThrow();
    expect(() => formatInvoiceNumber(1000, 2026)).toThrow();
  });
});

describe('formatDocDate', () => {
  it('formats ISO dates as YYYY/MM/DD for the document', () => {
    expect(formatDocDate('2026-09-30')).toBe('2026/09/30');
  });
});
